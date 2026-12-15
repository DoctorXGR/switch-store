// Switch Store self-update payload (updater.elf).
//
// The console service (switchd) downloads a newer GitHub release zip and
// unpacks only PPSA99420/ into /data/switchstore/update/stage/PPSA99420. The
// SDL app then streams this payload to the console's ELF loader (port 9021)
// and the updater:
//   1. stops the running switchd service (POST /api/shutdown)
//   2. kills the running Switch Store title (PPSA99420)
//   3. copies the staged PPSA99420/ tree over /data/homebrew/PPSA99420
//   4. records the applied release tag and relaunches PPSA99420.
//
// Build: prospero-clang -O2 updater.c -lSceUserService -lSceSystemService -lSceSysmodule -lSceNet -o updater.elf
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <fcntl.h>
#include <errno.h>
#include <dirent.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <netinet/in.h>
#include <arpa/inet.h>

#define UPDATE_DIR "/data/switchstore/update"
#define STAGE_PKG UPDATE_DIR "/stage/PPSA99420"
#define STAGE_READY UPDATE_DIR "/stage/ready"
#define APPLIED_FILE UPDATE_DIR "/applied"
#define LOG_FILE UPDATE_DIR "/updater.log"
#define PKG_DEST "/data/homebrew/PPSA99420"
#define SVC_PORT 34279

int sceLncUtilLaunchApp(const char* titleId, const char** argv, void* param);
int sceLncUtilSetAppFocus(unsigned int appId, int focus);
int sceLncUtilKillApp(unsigned int appId);
int sceUserServiceInitialize(void* p);
int sceUserServiceGetForegroundUser(int* userId);

typedef struct {
    uint32_t size;
    int32_t user_id;
    uint32_t app_opt;
    uint64_t crash_report;
    uint64_t check_flag;
} lnc_nat_t;

static void ulog(const char* msg) {
    FILE* f = fopen(LOG_FILE, "a");
    if (!f) return;
    fprintf(f, "[updater] %s\n", msg);
    fclose(f);
    printf("[updater] %s\n", msg);
    fflush(stdout);
}

static void trim_line(char* s) {
    size_t n = strlen(s);
    while (n > 0 && (s[n - 1] == '\n' || s[n - 1] == '\r' || s[n - 1] == ' ' || s[n - 1] == '\t')) s[--n] = 0;
    char* p = s;
    while (*p == ' ' || *p == '\t') p++;
    if (p != s) memmove(s, p, strlen(p) + 1);
}

static int read_small(const char* path, char* out, size_t cap) {
    out[0] = 0;
    FILE* f = fopen(path, "r");
    if (!f) return -1;
    if (!fgets(out, (int)cap, f)) { fclose(f); return -1; }
    fclose(f);
    trim_line(out);
    return out[0] ? 0 : -1;
}

static void mkdir_p(const char* path) {
    char tmp[600];
    snprintf(tmp, sizeof tmp, "%s", path);
    for (char* p = tmp + 1; *p; p++) {
        if (*p == '/') { *p = 0; mkdir(tmp, 0755); *p = '/'; }
    }
    mkdir(tmp, 0755);
}

static int copy_file(const char* src, const char* dst) {
    FILE* in = fopen(src, "rb");
    if (!in) return -1;
    char tmp[700];
    snprintf(tmp, sizeof tmp, "%s.updnew", dst);
    FILE* out = fopen(tmp, "wb");
    if (!out) { fclose(in); return -1; }
    char buf[65536];
    size_t n;
    int failed = 0;
    while ((n = fread(buf, 1, sizeof buf, in)) > 0) {
        if (fwrite(buf, 1, n, out) != n) { failed = 1; break; }
    }
    if (ferror(in)) failed = 1;
    if (fflush(out) != 0) failed = 1;
    fsync(fileno(out));
    fclose(out);
    fclose(in);
    if (failed) { unlink(tmp); return -1; }
    chmod(tmp, 0755);
    if (rename(tmp, dst) != 0) {
        /* destination may be in use / rename refused: replace in place */
        unlink(dst);
        if (rename(tmp, dst) != 0) {
            FILE* o2 = fopen(dst, "wb");
            if (!o2) { unlink(tmp); return -1; }
            FILE* i2 = fopen(tmp, "rb");
            if (!i2) { fclose(o2); unlink(tmp); return -1; }
            int bad = 0;
            while ((n = fread(buf, 1, sizeof buf, i2)) > 0)
                if (fwrite(buf, 1, n, o2) != n) { bad = 1; break; }
            fflush(o2);
            fsync(fileno(o2));
            fclose(i2);
            fclose(o2);
            unlink(tmp);
            return bad ? -1 : 0;
        }
    }
    return 0;
}

static int copy_tree(const char* src_dir, const char* dst_dir, int* copied, int* failed) {
    mkdir_p(dst_dir);
    DIR* d = opendir(src_dir);
    if (!d) return -1;
    struct dirent* e;
    while ((e = readdir(d))) {
        if (!strcmp(e->d_name, ".") || !strcmp(e->d_name, "..")) continue;
        char sp[700], dp[700];
        snprintf(sp, sizeof sp, "%s/%s", src_dir, e->d_name);
        snprintf(dp, sizeof dp, "%s/%s", dst_dir, e->d_name);
        struct stat st;
        if (stat(sp, &st) != 0) continue;
        if (S_ISDIR(st.st_mode)) {
            copy_tree(sp, dp, copied, failed);
        } else if (S_ISREG(st.st_mode)) {
            if (copy_file(sp, dp) == 0) {
                (*copied)++;
            } else {
                char msg[400];
                snprintf(msg, sizeof msg, "copy failed: %s -> %s (%s)", sp, dp, strerror(errno));
                ulog(msg);
                /* updater.elf is the payload currently executing; replacing it can
                   be refused on some filesystems. It is not needed for this
                   update to succeed, so do not block the applied marker on it. */
                if (strcmp(e->d_name, "updater.elf") != 0) (*failed)++;
            }
        }
    }
    closedir(d);
    return 0;
}

static void shutdown_service(void) {
    for (int attempt = 0; attempt < 3; attempt++) {
        int fd = socket(AF_INET, SOCK_STREAM, 0);
        if (fd < 0) return;
        struct timeval tv = {2, 0};
        setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof tv);
        setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof tv);
        struct sockaddr_in sa;
        memset(&sa, 0, sizeof sa);
        sa.sin_family = AF_INET;
        sa.sin_port = htons(SVC_PORT);
        sa.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
        if (connect(fd, (struct sockaddr*)&sa, sizeof sa) != 0) {
            close(fd);
            usleep(300000);
            continue;
        }
        const char* req = "POST /api/shutdown HTTP/1.0\r\nHost: 127.0.0.1\r\nContent-Length: 0\r\n\r\n";
        send(fd, req, strlen(req), 0);
        char tmp[256];
        recv(fd, tmp, sizeof tmp, 0);
        close(fd);
        ulog("shutdown request sent to switchd");
        return;
    }
    ulog("switchd shutdown request failed (continuing)");
}

static void kill_title(void) {
    for (unsigned n = 16; n > 0; n--) {
        unsigned id = 0xau + 0x2000u * (n - 1);
        if ((unsigned)sceLncUtilKillApp(id) == 0) {
            char msg[80];
            snprintf(msg, sizeof msg, "killed running app 0x%x", id);
            ulog(msg);
            return;
        }
    }
    ulog("no running app to kill");
}

static void launch_title(void) {
    sceUserServiceInitialize(0);
    int uid = -1;
    sceUserServiceGetForegroundUser(&uid);
    lnc_nat_t p;
    memset(&p, 0, sizeof p);
    p.size = sizeof p;
    p.user_id = uid;
    unsigned rc = (unsigned)sceLncUtilLaunchApp("PPSA99420", 0, &p);
    if (rc == 0x8094000cu) {
        kill_title();
        sleep(2);
        rc = (unsigned)sceLncUtilLaunchApp("PPSA99420", 0, &p);
    }
    if (rc < 0x80000000u) {
        sceLncUtilSetAppFocus(rc, 0);
        char msg[80];
        snprintf(msg, sizeof msg, "relaunched PPSA99420 rc=0x%x", rc);
        ulog(msg);
    } else {
        char msg[80];
        snprintf(msg, sizeof msg, "relaunch PPSA99420 failed rc=0x%x", rc);
        ulog(msg);
    }
}

int main(void) {
    mkdir_p("/data/switchstore");
    mkdir_p(UPDATE_DIR);
    char tag[80];
    if (read_small(STAGE_READY, tag, sizeof tag) != 0) {
        ulog("no staged update (stage/ready missing)");
        return 1;
    }
    char msg[200];
    snprintf(msg, sizeof msg, "installing %s from %s", tag, STAGE_PKG);
    ulog(msg);

    struct stat st;
    char need[300];
    snprintf(need, sizeof need, "%s/eboot.bin", STAGE_PKG);
    int okpkg = stat(need, &st) == 0 && st.st_size > 100000;
    snprintf(need, sizeof need, "%s/switchd.elf", STAGE_PKG);
    okpkg = okpkg && stat(need, &st) == 0 && st.st_size > 100000;
    if (!okpkg) {
        ulog("staged package is missing eboot.bin/switchd.elf - aborting");
        return 1;
    }

    /* Stop the old service first, then the running title, then swap files. */
    shutdown_service();
    kill_title();
    sleep(2);

    int copied = 0, failed = 0;
    copy_tree(STAGE_PKG, PKG_DEST, &copied, &failed);
    snprintf(msg, sizeof msg, "copied %d file(s), %d failure(s) to %s", copied, failed, PKG_DEST);
    ulog(msg);

    if (failed == 0 && copied > 0) {
        FILE* f = fopen(APPLIED_FILE, "w");
        if (f) {
            fprintf(f, "%s\n", tag);
            fflush(f);
            fsync(fileno(f));
            fclose(f);
        }
    }

    sleep(1);
    launch_title();
    return failed ? 1 : 0;
}

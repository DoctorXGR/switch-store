// Archive extraction on the console using libarchive (zip / rar / rar5 / 7z).
#include "svc.h"
#include <archive.h>
#include <archive_entry.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <unistd.h>
#include <fcntl.h>
#include <errno.h>
#include <sys/stat.h>

static const char* PASSWORDS[] = {
    "", "DLPSGAME.COM", "[DLPSGAME.COM]", "SuperPSX", "www.DLPSGAME.COM",
    "downloadgameps3.com", "hako", "pippo", "romslab", "switch", NULL
};

static int wanted_file(const char* name) {
    return ends_ci(name, ".nsp") || ends_ci(name, ".xci") || ends_ci(name, ".nsz") || ends_ci(name, ".nup");
}

static struct archive* open_archive(const char* path, const char* pw) {
    struct archive* a = archive_read_new();
    if (!a) return NULL;
    archive_read_support_filter_all(a);
    archive_read_support_format_all(a);
    if (pw && *pw) archive_read_add_passphrase(a, pw);
    if (archive_read_open_filename(a, path, 256 * 1024) != ARCHIVE_OK) {
        archive_read_free(a);
        return NULL;
    }
    return a;
}

static int run_extract(struct archive* a, extract_req_t* req, int* extracted, int* canceled) {
    struct archive_entry* entry = NULL;
    int rc;
    int last_err_rc = ARCHIVE_OK;
    *extracted = 0;
    *canceled = 0;
    unsigned char* buf = malloc(256 * 1024);
    if (!buf) {
        snprintf(req->err, sizeof req->err, "out of memory");
        return -1;
    }
    while ((rc = archive_read_next_header(a, &entry)) == ARCHIVE_OK) {
        if (req->cancel && *req->cancel) {
            snprintf(req->err, sizeof req->err, "cancelled");
            free(buf);
            *canceled = 1;
            return -1;
        }
        const char* pathname = archive_entry_pathname(entry);
        if (!pathname) continue;
        if (archive_entry_filetype(entry) != AE_IFREG) continue;
        char base[300];
        safe_filename(pathname, base, sizeof base);
        if (!wanted_file(base)) {
            slog("extract: skipping %s", pathname);
            archive_read_data_skip(a);
            continue;
        }
        char dest[600], part[640];
        snprintf(dest, sizeof dest, "%s/%s", req->dest_dir, base);
        snprintf(part, sizeof part, "%s.part", dest);
        int fd = open(part, O_WRONLY | O_CREAT | O_TRUNC, 0666);
        if (fd < 0) {
            snprintf(req->err, sizeof req->err, "cannot write %s: %d", part, errno);
            free(buf);
            return -1;
        }
        long long written = 0;
        ssize_t n;
        int wfail = 0;
        while ((n = archive_read_data(a, buf, 256 * 1024)) > 0) {
            if (req->cancel && *req->cancel) {
                close(fd);
                unlink(part);
                snprintf(req->err, sizeof req->err, "cancelled");
                free(buf);
                *canceled = 1;
                return -1;
            }
            ssize_t off = 0;
            while (off < n) {
                ssize_t w = write(fd, buf + off, (size_t)(n - off));
                if (w <= 0) {
                    if (errno == EINTR) continue;
                    close(fd);
                    unlink(part);
                    snprintf(req->err, sizeof req->err, "disk write failed (%d)", errno);
                    free(buf);
                    return -1;
                }
                off += w;
            }
            written += n;
            if (req->done_bytes) *req->done_bytes += n;
            (void)wfail;
        }
        if (n < 0) {
            close(fd);
            unlink(part);
            snprintf(req->err, sizeof req->err, "extract error: %s",
                     archive_error_string(a) ? archive_error_string(a) : "bad data");
            free(buf);
            return -1;
        }
        fsync(fd);
        close(fd);
        if (rename(part, dest) != 0) {
            unlink(part);
            snprintf(req->err, sizeof req->err, "rename failed (%d)", errno);
            free(buf);
            return -1;
        }
        (*extracted)++;
        slog("extract: wrote %s (%lld bytes)", dest, written);
    }
    last_err_rc = rc;
    free(buf);
    if (rc == ARCHIVE_EOF) return 0;
    if (archive_errno(a) == 0 && *extracted > 0) return 0;
    snprintf(req->err, sizeof req->err, "archive error: %s",
             archive_error_string(a) ? archive_error_string(a) : "corrupt archive");
    slog("extract: failed rc=%d errno=%d (%s)", last_err_rc, archive_errno(a), req->err);
    return -1;
}

/* Self-update package (SwitchStore-PPSA99422-vX.zip): extract every regular
   file under PPSA99422/ into stage_dir, preserving the folder layout
   (sce_module/, sce_sys/). Paths are validated: no absolute paths, no
   backslashes, no '..' components. The zip stays untouched. */
int extract_update_zip(const char* zip_path, const char* stage_dir, char* err, size_t errcap) {
    if (err && errcap) err[0] = 0;
    struct archive* a = archive_read_new();
    if (!a) { snprintf(err, errcap, "out of memory"); return -1; }
    archive_read_support_filter_all(a);
    archive_read_support_format_zip(a);
    if (archive_read_open_filename(a, zip_path, 256 * 1024) != ARCHIVE_OK) {
        const char* ae = archive_error_string(a);
        snprintf(err, errcap, "cannot open update zip: %s", ae ? ae : "bad archive");
        archive_read_free(a);
        return -1;
    }
    unsigned char* buf = malloc(131072);
    if (!buf) {
        snprintf(err, errcap, "out of memory");
        archive_read_close(a);
        archive_read_free(a);
        return -1;
    }
    int files = 0, ret = 0, rc = ARCHIVE_OK;
    struct archive_entry* entry = NULL;
    while ((rc = archive_read_next_header(a, &entry)) == ARCHIVE_OK) {
        const char* pathname = archive_entry_pathname(entry);
        if (!pathname) continue;
        while (pathname[0] == '.' && pathname[1] == '/') pathname += 2;
        if (archive_entry_filetype(entry) != AE_IFREG) continue;
        if (strncmp(pathname, "PPSA99422/", 10) != 0) continue;
        int bad = pathname[0] == '/' || strchr(pathname, '\\') != NULL || strchr(pathname, ':') != NULL;
        const char* p = pathname;
        while (!bad && *p) {
            const char* seg = p;
            while (*p && *p != '/') p++;
            size_t sl = (size_t)(p - seg);
            if (sl == 0 || (sl == 2 && seg[0] == '.' && seg[1] == '.')) bad = 1;
            if (*p == '/') p++;
        }
        if (bad || strlen(pathname) > 240) {
            snprintf(err, errcap, "unsafe path in update zip");
            ret = -1;
            break;
        }
        char dest[700];
        snprintf(dest, sizeof dest, "%s/%s", stage_dir, pathname);
        char dir[700];
        snprintf(dir, sizeof dir, "%s", dest);
        char* slash = strrchr(dir, '/');
        if (slash) { *slash = 0; mkdir_p(dir); }
        char part[740];
        snprintf(part, sizeof part, "%s.part", dest);
        int fd = open(part, O_WRONLY | O_CREAT | O_TRUNC, 0666);
        if (fd < 0) {
            snprintf(err, errcap, "cannot write %s (%d)", part, errno);
            ret = -1;
            break;
        }
        ssize_t n;
        int wfail = 0;
        while ((n = archive_read_data(a, buf, 131072)) > 0) {
            ssize_t off = 0;
            while (off < n) {
                ssize_t w = write(fd, buf + off, (size_t)(n - off));
                if (w <= 0) {
                    if (errno == EINTR) continue;
                    wfail = 1;
                    break;
                }
                off += w;
            }
            if (wfail) break;
        }
        if (n >= 0 && !wfail) fsync(fd);
        close(fd);
        if (n < 0 || wfail) {
            unlink(part);
            snprintf(err, errcap, "extract failed for %s", pathname);
            ret = -1;
            break;
        }
        unlink(dest);
        if (rename(part, dest) != 0) {
            unlink(part);
            snprintf(err, errcap, "rename failed for %s (%d)", dest, errno);
            ret = -1;
            break;
        }
        files++;
    }
    if (ret == 0) {
        if (rc != ARCHIVE_EOF && rc != ARCHIVE_OK) {
            const char* ae = archive_error_string(a);
            snprintf(err, errcap, "archive error: %s", ae ? ae : "corrupt update zip");
            ret = -1;
        } else if (files == 0) {
            snprintf(err, errcap, "update zip has no PPSA99422 files");
            ret = -1;
        }
    }
    free(buf);
    archive_read_close(a);
    archive_read_free(a);
    return ret;
}

int extract_archive(extract_req_t* req) {
    req->err[0] = 0;
    mkdir_p(req->dest_dir);
    char last_err[256] = "archive could not be opened";
    for (int i = 0; PASSWORDS[i]; i++) {
        struct archive* a = open_archive(req->archive_path, PASSWORDS[i]);
        if (!a) continue;
        int extracted = 0, canceled = 0;
        req->err[0] = 0;
        int r = run_extract(a, req, &extracted, &canceled);
        int aerr = archive_errno(a);
        archive_read_close(a);
        archive_read_free(a);
        if (r == 0) {
            slog("extract: done with password '%s' (%d files)", PASSWORDS[i][0] ? PASSWORDS[i] : "(none)", extracted);
            if (extracted == 0) {
                snprintf(req->err, sizeof req->err, "archive did not contain .nsp/.xci/.nsz/.nup files");
                return -1;
            }
            unlink(req->archive_path);
            return 0;
        }
        if (canceled) return -1;
        if (extracted > 0) return -1; /* real extraction error, not a password problem */
        if (aerr == EINVAL || aerr == EPERM || aerr == EACCES) {
            /* wrong password / encrypted entry: try the next known password */
            snprintf(last_err, sizeof last_err, "%s", req->err[0] ? req->err : "encrypted archive");
            continue;
        }
        snprintf(last_err, sizeof last_err, "%s", req->err[0] ? req->err : "archive error");
        /* try next password only when the archive looks encrypted */
        if (!strcasestr(req->err, "pass") && !strcasestr(req->err, "encrypt") && !strcasestr(req->err, "decrypt"))
            break;
    }
    snprintf(req->err, sizeof req->err, "%s", last_err);
    return -1;
}

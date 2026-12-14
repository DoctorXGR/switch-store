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

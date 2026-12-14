// Switch Store console service (switchd) - shared declarations.
#pragma once
#include <stddef.h>
#include <stdint.h>
#include <time.h>

#define SVC_PORT 34279
#define DATA_ROOT "/data/switchstore"
#define CATALOG_FILE DATA_ROOT "/catalog.tsv"
#define COVERS_DIR DATA_ROOT "/covers"
#define POSTS_DIR DATA_ROOT "/posts"
#define DL_DIR DATA_ROOT "/downloads"
#define LIB_FILE DATA_ROOT "/library.tsv"
#define LOG_FILE DATA_ROOT "/service.log"
#define EGL_ROOT "/data/eglantineps5"
#define EGL_ROMS "/data/eglantineps5/roms"
#define EGL_UPD "/data/eglantineps5/updates"

void slog(const char* fmt, ...);
void mkdir_p(const char* path);
void safe_filename(const char* in, char* out, size_t cap);
void url_encode(const char* in, char* out, size_t cap);
void url_decode(const char* in, char* out, size_t cap);
int ends_ci(const char* s, const char* suf);
int contains_ci(const char* hay, const char* needle);
void json_escape(const char* in, char* out, size_t cap);
long long now_ms(void);

/* Cookies from the PS5 browser (NKCookie.jar.db) */
void cookies_apply_host(void* curl_handle, const char* host);
void cookies_apply_browser(void* curl_handle, const char* url);

/* Archive extraction (libarchive): returns 0 on success. */
typedef struct {
    const char* archive_path;
    const char* dest_dir;
    volatile int* cancel;
    volatile long long* done_bytes;
    volatile long long* total_bytes;
    char err[256];
} extract_req_t;
int extract_archive(extract_req_t* req);

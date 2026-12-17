// Share.zip (share.zip) link resolution core for switchd.
//
// A share.zip download link (seen on nswitchroms.net posts as
//   https://share.zip/file/<publicId>#<name>.7z
// ) is a SPA file page backed by https://api.share.zip/api/v1. The real file
// URL is only handed out by POST /public/files/<id>/download with a Cap
// captcha token: the server issues a proof-of-work + browser-instrumentation
// challenge (POST /cap/challenge), the widget solves it locally and redeems it
// (POST /cap/redeem). This file implements the pure computational half so it
// can be unit-tested on the host: base64 + raw-deflate decoding of the
// instrumentation script, the SHA-256 proof-of-work, a tiny evaluator for the
// script's arithmetic block and the JSON assembly for /cap/redeem.
//
// The HTTP calls themselves (metadata, challenge, redeem, download) live in
// switchd.c (resolve_sharezip), which uses the existing curl helpers.
#ifndef SHAREZIP_H
#define SHAREZIP_H

#include <stddef.h>

// Extract the public file id from a share.zip URL (/file/<id> or /files/<id>).
// Returns 0 on success, -1 when the URL is not a share.zip file link.
int sharezip_public_id(const char* url, char* out, size_t cap);

// Solve a Cap challenge (the JSON body returned by POST /cap/challenge) and
// build the full JSON request body for POST /cap/redeem:
//   {"token":..,"solutions":[nonce,...],"instr":{"i":<nonce>,"state":{..},"ts":<ms>}}
// now_epoch_ms is wall time in milliseconds.
// On success returns 0 and *out_json is a malloc'ed NUL-terminated string the
// caller frees. On failure returns -1 and fills err (if provided).
int sharezip_cap_build_redeem(const char* challenge_json, long long now_epoch_ms, char** out_json,
                              char* err, size_t errcap);

// Evaluate the arithmetic block of the instrumentation script (exposed for
// host tests). Names come from the script's object build; values are int64.
int sharezip_instr_eval(const char* script, size_t slen, char names[][32], long long* vals, int max_n, int* out_n,
                        char* err, size_t errcap);

#endif

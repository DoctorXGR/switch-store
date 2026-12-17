// Share.zip link resolution core (see sharezip.h).
#ifndef _GNU_SOURCE
#define _GNU_SOURCE
#endif
#include "sharezip.h"
#include "vendor/cjson/cJSON.h"

#include <ctype.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <zlib.h>

/* ------------------------------------------------------------------ URLs */

int sharezip_public_id(const char* url, char* out, size_t cap) {
    if (!url || !out || cap < 8) return -1;
    out[0] = 0;
    char low[1200];
    snprintf(low, sizeof low, "%.1100s", url);
    for (char* p = low; *p; p++) *p = (char)tolower((unsigned char)*p);
    if (!strstr(low, "share.zip")) return -1;
    const char* p = strstr(low, "://");
    p = p ? p + 3 : low;
    if (strncmp(p, "share.zip", 9) != 0 && strncmp(p, "www.share.zip", 13) != 0) return -1;
    const char* slash = strchr(p, '/');
    if (!slash) return -1;
    slash++;
    if (!strncmp(slash, "file/", 5)) slash += 5;
    else if (!strncmp(slash, "files/", 6)) slash += 6;
    else return -1;
    size_t n = 0;
    while (slash[n] && slash[n] != '/' && slash[n] != '?' && slash[n] != '#' && slash[n] != '&' && n + 1 < cap) {
        unsigned char c = (unsigned char)slash[n];
        if (!(isalnum(c) || c == '-' || c == '_')) break;
        out[n] = (char)c;
        n++;
    }
    out[n] = 0;
    return n >= 16 ? 0 : -1;
}

/* ------------------------------------------------------------------ SHA-256 */

static const uint32_t SHA_IV[8] = {0x6a09e667u, 0xbb67ae85u, 0x3c6ef372u, 0xa54ff53au,
                                   0x510e527fu, 0x9b05688cu, 0x1f83d9abu, 0x5be0cd19u};
static const uint32_t SHA_K[64] = {
    0x428a2f98u, 0x71374491u, 0xb5c0fbcfu, 0xe9b5dba5u, 0x3956c25bu, 0x59f111f1u, 0x923f82a4u, 0xab1c5ed5u,
    0xd807aa98u, 0x12835b01u, 0x243185beu, 0x550c7dc3u, 0x72be5d74u, 0x80deb1feu, 0x9bdc06a7u, 0xc19bf174u,
    0xe49b69c1u, 0xefbe4786u, 0x0fc19dc6u, 0x240ca1ccu, 0x2de92c6fu, 0x4a7484aau, 0x5cb0a9dcu, 0x76f988dau,
    0x983e5152u, 0xa831c66du, 0xb00327c8u, 0xbf597fc7u, 0xc6e00bf3u, 0xd5a79147u, 0x06ca6351u, 0x14292967u,
    0x27b70a85u, 0x2e1b2138u, 0x4d2c6dfcu, 0x53380d13u, 0x650a7354u, 0x766a0abbu, 0x81c2c92eu, 0x92722c85u,
    0xa2bfe8a1u, 0xa81a664bu, 0xc24b8b70u, 0xc76c51a3u, 0xd192e819u, 0xd6990624u, 0xf40e3585u, 0x106aa070u,
    0x19a4c116u, 0x1e376c08u, 0x2748774cu, 0x34b0bcb5u, 0x391c0cb3u, 0x4ed8aa4au, 0x5b9cca4fu, 0x682e6ff3u,
    0x748f82eeu, 0x78a5636fu, 0x84c87814u, 0x8cc70208u, 0x90befffau, 0xa4506cebu, 0xbef9a3f7u, 0xc67178f2u};

static uint32_t ror32(uint32_t x, int n) { return (x >> n) | (x << (32 - n)); }

static void sha256_compress(uint32_t st[8], const unsigned char b[64]) {
    uint32_t w[64];
    for (int i = 0; i < 16; i++)
        w[i] = ((uint32_t)b[i * 4] << 24) | ((uint32_t)b[i * 4 + 1] << 16) | ((uint32_t)b[i * 4 + 2] << 8) |
               (uint32_t)b[i * 4 + 3];
    for (int i = 16; i < 64; i++) {
        uint32_t s0 = ror32(w[i - 15], 7) ^ ror32(w[i - 15], 18) ^ (w[i - 15] >> 3);
        uint32_t s1 = ror32(w[i - 2], 17) ^ ror32(w[i - 2], 19) ^ (w[i - 2] >> 10);
        w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    uint32_t a = st[0], bb = st[1], c = st[2], d = st[3], e = st[4], f = st[5], g = st[6], h = st[7];
    for (int i = 0; i < 64; i++) {
        uint32_t S1 = ror32(e, 6) ^ ror32(e, 11) ^ ror32(e, 25);
        uint32_t ch = (e & f) ^ ((~e) & g);
        uint32_t t1 = h + S1 + ch + SHA_K[i] + w[i];
        uint32_t S0 = ror32(a, 2) ^ ror32(a, 13) ^ ror32(a, 22);
        uint32_t maj = (a & bb) ^ (a & c) ^ (bb & c);
        uint32_t t2 = S0 + maj;
        h = g; g = f; f = e; e = d + t1; d = c; c = bb; bb = a; a = t1 + t2;
    }
    st[0] += a; st[1] += bb; st[2] += c; st[3] += d;
    st[4] += e; st[5] += f; st[6] += g; st[7] += h;
}

/* SHA-256 of a short (< 56 bytes) message held in one 64-byte block. */
static void sha256_words(const unsigned char block[64], uint32_t out[8]) {
    memcpy(out, SHA_IV, sizeof SHA_IV);
    sha256_compress(out, block);
}

/* ------------------------------------------------------------------ Cap challenge */

/* FNV-1a (32-bit) of a NUL-terminated string. */
static uint32_t cap_fnv1a(const char* s) {
    uint32_t h = 2166136261u;
    for (; *s; s++) {
        h ^= (unsigned char)*s;
        h = h + (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24);
    }
    return h;
}

/* Cap's PRNG hex string: xorshift32 seeded with fnv1a(seed), 8 lowercase hex
   digits per step, truncated to len. */
static void cap_Z(const char* seed, int len, char* out) {
    static const char hx[] = "0123456789abcdef";
    uint32_t t = cap_fnv1a(seed);
    int o = 0;
    while (o < len) {
        t ^= t << 13;
        t ^= t >> 17;
        t ^= t << 5;
        uint32_t v = t;
        char buf[9];
        for (int k = 7; k >= 0; k--) {
            buf[k] = hx[v & 15u];
            v >>= 4;
        }
        for (int k = 0; k < 8 && o < len; k++) out[o++] = buf[k];
    }
    out[len] = 0;
}

static int uint_to_dec(unsigned long long n, char* out) {
    char t[24];
    int k = 0;
    do {
        t[k++] = (char)('0' + (int)(n % 10));
        n /= 10;
    } while (n && k < 24);
    for (int i = 0; i < k; i++) out[i] = t[k - 1 - i];
    return k;
}

/* Find a nonce n >= 0 with sha256(salt || decimal(n)) beginning with the hex
   target (d hex digits). Returns 1 when found. */
static int cap_solve_one(const char* salt, int slen, const char* target_hex, int d, unsigned long long* nonce_out) {
    int bits = 4 * d;
    int nbytes = bits / 8;
    int rembits = bits % 8;
    /* target hex -> bytes (pad an odd digit count with a trailing '0') */
    unsigned char tgt[32];
    memset(tgt, 0, sizeof tgt);
    int hexlen = d;
    for (int i = 0; i < (hexlen + 1) / 2 && i < (int)sizeof tgt; i++) {
        char a = target_hex[i * 2];
        char b = (i * 2 + 1 < hexlen) ? target_hex[i * 2 + 1] : '0';
        int hi = isdigit((unsigned char)a) ? a - '0' : (tolower((unsigned char)a) - 'a' + 10);
        int lo = isdigit((unsigned char)b) ? b - '0' : (tolower((unsigned char)b) - 'a' + 10);
        if (hi < 0 || hi > 15 || lo < 0 || lo > 15) return 0;
        tgt[i] = (unsigned char)((hi << 4) | lo);
    }
    unsigned char remmask = rembits > 0 ? (unsigned char)((0xFFu << (8 - rembits)) & 0xFFu) : 0;
    if (nbytes <= 0 || nbytes > 32) return 0;
    if (slen + 1 + 20 + 1 > 55) return 0; /* one-block message limit */

    unsigned long long n = 0;
    for (;;) {
        unsigned char block[64];
        memset(block, 0, sizeof block);
        memcpy(block, salt, (size_t)slen);
        int dl = uint_to_dec(n, (char*)(block + slen));
        int mlen = slen + dl;
        block[mlen] = 0x80;
        uint64_t bitslen = (uint64_t)mlen * 8;
        for (int i = 0; i < 8; i++) block[56 + i] = (unsigned char)(bitslen >> (56 - 8 * i));
        uint32_t out[8];
        sha256_words(block, out);
        int ok = 1;
        for (int i = 0; i < nbytes; i++) {
            unsigned char byte = (unsigned char)(out[i / 4] >> (24 - 8 * (i % 4)));
            if (i == nbytes - 1 && rembits > 0) {
                if ((byte & remmask) != (tgt[i] & remmask)) { ok = 0; break; }
            } else if (byte != tgt[i]) {
                ok = 0;
                break;
            }
        }
        if (ok) {
            *nonce_out = n;
            return 1;
        }
        n++;
        if (n > 4000000000ULL) return 0; /* never expected (d <= 4 usually) */
    }
}

/* ------------------------------------------------------------------ base64 / raw deflate */

static int b64val(int c) {
    if (c >= 'A' && c <= 'Z') return c - 'A';
    if (c >= 'a' && c <= 'z') return c - 'a' + 26;
    if (c >= '0' && c <= '9') return c - '0' + 52;
    if (c == '+' || c == '-') return 62;
    if (c == '/' || c == '_') return 63;
    return -1;
}

static unsigned char* b64_decode(const char* in, size_t* outlen) {
    size_t n = strlen(in);
    unsigned char* out = (unsigned char*)malloc(n / 4 * 3 + 8);
    if (!out) return NULL;
    size_t o = 0;
    int val = 0, valb = -8;
    for (size_t i = 0; i < n; i++) {
        unsigned char c = (unsigned char)in[i];
        if (c == '=') break;
        int d = b64val(c);
        if (d < 0) continue;
        val = (val << 6) | d;
        valb += 6;
        if (valb >= 0) {
            out[o++] = (unsigned char)((val >> valb) & 0xFF);
            valb -= 8;
            if (valb < -16) valb = -8;
        }
    }
    *outlen = o;
    return out;
}

/* Inflate raw-deflate bytes into a NUL-terminated text buffer. */
static char* inflate_raw_text(const unsigned char* in, size_t inlen, size_t* outlen) {
    z_stream zs;
    memset(&zs, 0, sizeof zs);
    if (inflateInit2(&zs, -MAX_WBITS) != Z_OK) return NULL;
    size_t cap = 32768;
    unsigned char* buf = (unsigned char*)malloc(cap + 1);
    if (!buf) {
        inflateEnd(&zs);
        return NULL;
    }
    zs.next_in = (Bytef*)in;
    zs.avail_in = (uInt)inlen;
    size_t have = 0;
    int rc = Z_OK;
    for (;;) {
        if (have + 4096 > cap) {
            if (cap >= 1024 * 1024) break;
            size_t ncap = cap * 2;
            unsigned char* nb = (unsigned char*)realloc(buf, ncap + 1);
            if (!nb) { free(buf); inflateEnd(&zs); return NULL; }
            buf = nb;
            cap = ncap;
        }
        zs.next_out = buf + have;
        zs.avail_out = (uInt)(cap - have);
        rc = inflate(&zs, Z_NO_FLUSH);
        have = cap - zs.avail_out;
        if (rc == Z_STREAM_END) break;
        if (rc != Z_OK) break;
        if (zs.avail_out == 0) continue;
        if (zs.avail_in == 0) break;
    }
    inflateEnd(&zs);
    if (rc != Z_STREAM_END || have == 0) {
        free(buf);
        return NULL;
    }
    buf[have] = 0;
    if (outlen) *outlen = have;
    return (char*)buf;
}

/* ------------------------------------------------------------------ instrumentation evaluator
 *
 * The Cap instrumentation blob is a small generated script. Only its
 * arithmetic block matters for the signed state:
 *   var a=N;var b=N;var c=N;var d=N;
 *   function XOR3(a,b,c){ ... }            -> (a^b)|(b^c) effect
 *   function DOM3(x,y,z){ ... }            -> deterministic tree-sum helper
 *   <statements combining the four vars with ^ & | ~ calls and navigator.userAgent>
 *   <var>=((<var>^K)&0x7FFFFFFF)%900000+100000;
 *   var obj={};obj["a"]=a;...;return obj;
 */

#define SZ_MAX_VARS 4

typedef struct {
    char name[32];
    long long val;
} sz_var;

typedef struct {
    const char* text;
    size_t len;
    size_t pos;
    sz_var vars[SZ_MAX_VARS];
    int nvars;
    char fn_arr[32];
    char fn_dom[32];
    int ok;
} sz_ev;

static void sk_ws(sz_ev* e) {
    while (e->pos < e->len && isspace((unsigned char)e->text[e->pos])) e->pos++;
}

static int is_ident_start(int c) { return isalpha(c) || c == '_' || c == '$'; }
static int is_ident_char(int c) { return isalnum(c) || c == '_' || c == '$' || c == '.'; }

static int read_ident(sz_ev* e, char* out, size_t cap) {
    sk_ws(e);
    size_t s = e->pos;
    if (s >= e->len || !is_ident_start((unsigned char)e->text[s])) return 0;
    size_t i = s;
    while (i < e->len && is_ident_char((unsigned char)e->text[i])) i++;
    size_t n = i - s;
    if (n >= cap) n = cap - 1;
    memcpy(out, e->text + s, n);
    out[n] = 0;
    e->pos = i;
    return 1;
}

/* ---- DOM3 helper: mirrors  g(x,y,z){build 3 A-levels of 8 divs; sum texts up to root; %256} */
typedef struct {
    int parent;
    int child_n;
    int child[8];
    long long text;
} sz_dom;

static int dom_A(sz_dom* ns, int* nn, int p, long long v) {
    for (int i = 0; i < 8; i++) {
        int c = (*nn)++;
        if (c >= 63) return p;
        ns[c].parent = p;
        ns[c].child_n = 0;
        ns[c].text = v;
        if (ns[p].child_n < 8) ns[p].child[ns[p].child_n++] = c;
        if ((((int32_t)v) & 1) == 0) p = c;
        v = (long long)((int32_t)v >> 1);
    }
    return p;
}

static long long dom_B(sz_dom* ns, int n, int r, long long s) {
    if (n < 0 || n == r) return s % 256;
    ns[n].child_n = 0; /* removeChild loop */
    return dom_B(ns, ns[n].parent, r, s + ns[n].text);
}

static long long dom_eval3(long long x, long long y, long long z) {
    sz_dom ns[64];
    memset(ns, 0, sizeof ns);
    int nn = 1;
    ns[0].parent = -1;
    int p1 = dom_A(ns, &nn, 0, x);
    int p2 = dom_A(ns, &nn, p1, y);
    int p3 = dom_A(ns, &nn, p2, z);
    return dom_B(ns, p3, 0, 0);
}

/* ---- expression parser ---- */
static long long js_ternary(sz_ev* e);

static long long v_and(long long a, long long b) {
    return (long long)(int32_t)((uint32_t)(int32_t)a & (uint32_t)(int32_t)b);
}
static long long v_or(long long a, long long b) {
    return (long long)(int32_t)((uint32_t)(int32_t)a | (uint32_t)(int32_t)b);
}
static long long v_xor(long long a, long long b) {
    return (long long)(int32_t)((uint32_t)(int32_t)a ^ (uint32_t)(int32_t)b);
}

static long long js_primary(sz_ev* e) {
    sk_ws(e);
    if (e->pos >= e->len) { e->ok = 0; return 0; }
    char c = e->text[e->pos];
    if (c == '(') {
        e->pos++;
        long long v = js_ternary(e);
        sk_ws(e);
        if (e->pos < e->len && e->text[e->pos] == ')') e->pos++;
        return v;
    }
    if (isdigit((unsigned char)c)) {
        size_t s = e->pos;
        if (c == '0' && e->pos + 1 < e->len && (e->text[e->pos + 1] == 'x' || e->text[e->pos + 1] == 'X')) {
            e->pos += 2;
            unsigned long long v = 0;
            while (e->pos < e->len && isxdigit((unsigned char)e->text[e->pos])) {
                char h = e->text[e->pos++];
                v = v * 16 + (unsigned long long)(isdigit((unsigned char)h) ? h - '0' : tolower((unsigned char)h) - 'a' + 10);
            }
            return (long long)v;
        }
        long long v = 0;
        while (e->pos < e->len && isdigit((unsigned char)e->text[e->pos])) {
            v = v * 10 + (e->text[e->pos] - '0');
            e->pos++;
        }
        (void)s;
        return v;
    }
    if (is_ident_start((unsigned char)c)) {
        char id[64];
        if (!read_ident(e, id, sizeof id)) { e->ok = 0; return 0; }
        sk_ws(e);
        if (e->pos < e->len && e->text[e->pos] == '(') {
            e->pos++;
            long long args[3] = {0, 0, 0};
            int na = 0;
            if (e->pos < e->len && e->text[e->pos] == ')') {
                e->pos++;
            } else {
                for (;;) {
                    long long a = js_ternary(e);
                    if (na < 3) args[na++] = a;
                    sk_ws(e);
                    if (e->pos < e->len && e->text[e->pos] == ',') { e->pos++; continue; }
                    if (e->pos < e->len && e->text[e->pos] == ')') { e->pos++; break; }
                    e->ok = 0;
                    return 0;
                }
            }
            if (!strcmp(id, e->fn_dom)) return dom_eval3(args[0], args[1], args[2]);
            if (!strcmp(id, e->fn_arr)) {
                /* function(a,b,c) => (b^a) | (c^b) as int32 */
                return v_or(v_xor(args[0], args[1]), v_xor(args[1], args[2]));
            }
            /* unknown call: not expected in the generated script */
            e->ok = 0;
            return 0;
        }
        if (!strcmp(id, "navigator.userAgent")) return 1; /* truthy in a browser */
        for (int i = 0; i < e->nvars; i++)
            if (!strcmp(e->vars[i].name, id)) return e->vars[i].val;
        e->ok = 0;
        return 0;
    }
    e->ok = 0;
    return 0;
}

static long long js_unary(sz_ev* e) {
    sk_ws(e);
    if (e->pos < e->len) {
        char c = e->text[e->pos];
        if (c == '~') { e->pos++; return (long long)(int32_t)~(int32_t)js_unary(e); }
        if (c == '-') { e->pos++; return -js_unary(e); }
        if (c == '+') { e->pos++; return js_unary(e); }
        if (c == '!') { e->pos++; return js_unary(e) ? 0 : 1; }
    }
    return js_primary(e);
}

static long long js_mul(sz_ev* e) {
    long long v = js_unary(e);
    for (;;) {
        sk_ws(e);
        if (e->pos >= e->len) break;
        char c = e->text[e->pos];
        if (c != '*' && c != '/' && c != '%') break;
        e->pos++;
        long long r = js_unary(e);
        if (c == '*') v = v * r;
        else if (c == '/') v = r ? v / r : 0;
        else v = r ? v % r : 0;
    }
    return v;
}

static long long js_add(sz_ev* e) {
    long long v = js_mul(e);
    for (;;) {
        sk_ws(e);
        if (e->pos >= e->len) break;
        char c = e->text[e->pos];
        if (c != '+' && c != '-') break;
        e->pos++;
        long long r = js_mul(e);
        v = (c == '+') ? v + r : v - r;
    }
    return v;
}

static long long js_and(sz_ev* e) {
    long long v = js_add(e);
    for (;;) {
        sk_ws(e);
        if (e->pos >= e->len || e->text[e->pos] != '&') break;
        if (e->pos + 1 < e->len && e->text[e->pos + 1] == '&') break;
        e->pos++;
        v = v_and(v, js_add(e));
    }
    return v;
}

static long long js_xor(sz_ev* e) {
    long long v = js_and(e);
    for (;;) {
        sk_ws(e);
        if (e->pos >= e->len || e->text[e->pos] != '^') break;
        e->pos++;
        v = v_xor(v, js_and(e));
    }
    return v;
}

static long long js_or(sz_ev* e) {
    long long v = js_xor(e);
    for (;;) {
        sk_ws(e);
        if (e->pos >= e->len || e->text[e->pos] != '|') break;
        if (e->pos + 1 < e->len && e->text[e->pos + 1] == '|') break;
        e->pos++;
        v = v_or(v, js_xor(e));
    }
    return v;
}

static long long js_ternary(sz_ev* e) {
    long long c = js_or(e);
    sk_ws(e);
    if (e->pos < e->len && e->text[e->pos] == '?') {
        e->pos++;
        long long a = js_ternary(e);
        sk_ws(e);
        if (e->pos < e->len && e->text[e->pos] == ':') e->pos++;
        long long b = js_ternary(e);
        return c ? a : b;
    }
    return c;
}

/* Parse "function name(params){...}" and skip it. Returns 1 on success. */
static int skip_function(const char* script, size_t slen, size_t* pos, char* name, size_t namecap, char* params,
                         size_t pcap) {
    size_t p = *pos;
    while (p < slen && isspace((unsigned char)script[p])) p++;
    if (strncmp(script + p, "function", 8) != 0) return 0;
    p += 8;
    while (p < slen && isspace((unsigned char)script[p])) p++;
    size_t ns = p;
    while (p < slen && (isalnum((unsigned char)script[p]) || script[p] == '_' || script[p] == '$')) p++;
    size_t nl = p - ns;
    if (nl == 0 || nl >= namecap) return 0;
    memcpy(name, script + ns, nl);
    name[nl] = 0;
    while (p < slen && isspace((unsigned char)script[p])) p++;
    if (p >= slen || script[p] != '(') return 0;
    p++;
    size_t ps = p;
    while (p < slen && script[p] != ')') p++;
    if (p >= slen) return 0;
    size_t pl = p - ps;
    if (pl >= pcap) pl = pcap - 1;
    memcpy(params, script + ps, pl);
    params[pl] = 0;
    p++; /* ')' */
    while (p < slen && isspace((unsigned char)script[p])) p++;
    if (p >= slen || script[p] != '{') return 0;
    int depth = 0;
    for (; p < slen; p++) {
        if (script[p] == '{') depth++;
        else if (script[p] == '}') {
            depth--;
            if (depth == 0) { p++; break; }
        }
    }
    if (depth != 0) return 0;
    *pos = p;
    return 1;
}

/* Evaluate the instrumentation script's arithmetic block.
   Fills names/vals (up to max_n), sets *out_n. Returns 0 on success. */
int sharezip_instr_eval(const char* script, size_t slen, char names[][32], long long* vals, int max_n, int* out_n,
                        char* err, size_t errcap) {
    if (out_n) *out_n = 0;
    sz_ev ev;
    memset(&ev, 0, sizeof ev);
    ev.text = script;
    ev.len = slen;
    ev.ok = 1;
    /* 1) locate the four consecutive `var X=<digits>;` declarations */
    size_t p = 0;
    int found = 0;
    for (; p + 8 < slen; p++) {
        if (strncmp(script + p, "var ", 4) != 0) continue;
        if (p > 0 && (isalnum((unsigned char)script[p - 1]) || script[p - 1] == '_')) continue;
        sz_var tv[SZ_MAX_VARS];
        size_t q = p;
        int nv = 0;
        int ok = 1;
        for (; nv < SZ_MAX_VARS; nv++) {
            if (q + 4 >= slen || strncmp(script + q, "var ", 4) != 0) { ok = 0; break; }
            q += 4;
            size_t ns = q;
            while (q < slen && (isalnum((unsigned char)script[q]) || script[q] == '_' || script[q] == '$')) q++;
            size_t nl = q - ns;
            if (nl == 0 || nl >= sizeof tv[0].name) { ok = 0; break; }
            memcpy(tv[nv].name, script + ns, nl);
            tv[nv].name[nl] = 0;
            if (q >= slen || script[q] != '=') { ok = 0; break; }
            q++;
            size_t ds = q;
            long long v = 0;
            while (q < slen && isdigit((unsigned char)script[q])) { v = v * 10 + (script[q] - '0'); q++; }
            if (q == ds) { ok = 0; break; }
            if (q >= slen || script[q] != ';') { ok = 0; break; }
            q++;
            tv[nv].val = v;
        }
        if (ok && nv == SZ_MAX_VARS) {
            memcpy(ev.vars, tv, sizeof tv);
            ev.nvars = SZ_MAX_VARS;
            p = q;
            found = 1;
            break;
        }
    }
    if (!found) {
        if (err && errcap) snprintf(err, errcap, "instr: variable block not found");
        return -1;
    }
    /* 2) two helper functions */
    for (int f = 0; f < 2; f++) {
        char fn[32] = "", params[64] = "";
        if (!skip_function(script, slen, &p, fn, sizeof fn, params, sizeof params)) {
            if (err && errcap) snprintf(err, errcap, "instr: helper function %d not parsed", f + 1);
            return -1;
        }
        /* strip whitespace from params for matching */
        char pp[64];
        size_t pn = 0;
        for (size_t i = 0; params[i] && pn + 1 < sizeof pp; i++)
            if (!isspace((unsigned char)params[i])) pp[pn++] = params[i];
        pp[pn] = 0;
        if (!strcmp(pp, "x,y,z") || (!ev.fn_dom[0] && f == 1)) snprintf(ev.fn_dom, sizeof ev.fn_dom, "%s", fn);
        else if (!strcmp(pp, "a,b,c") || (!ev.fn_arr[0] && f == 0)) snprintf(ev.fn_arr, sizeof ev.fn_arr, "%s", fn);
    }
    if (!ev.fn_arr[0] || !ev.fn_dom[0]) {
        if (err && errcap) snprintf(err, errcap, "instr: helper functions not identified");
        return -1;
    }
    /* 3) statements until the object build (`var X={};`) */
    ev.pos = p;
    int guard = 0;
    for (;;) {
        if (++guard > 400) { ev.ok = 0; break; }
        sk_ws(&ev);
        if (ev.pos >= ev.len) break;
        if (!strncmp(script + ev.pos, "var ", 4) || !strncmp(script + ev.pos, "return", 6)) break;
        char lhs[32];
        if (!read_ident(&ev, lhs, sizeof lhs)) { ev.ok = 0; break; }
        sk_ws(&ev);
        if (ev.pos >= ev.len || script[ev.pos] != '=') { ev.ok = 0; break; }
        ev.pos++;
        if (ev.pos + 1 < ev.len && script[ev.pos + 1] == '=') { ev.ok = 0; break; } /* not expected */
        long long v = js_ternary(&ev);
        if (!ev.ok) break;
        sk_ws(&ev);
        if (ev.pos < ev.len && script[ev.pos] == ';') ev.pos++;
        int slot = -1;
        for (int i = 0; i < ev.nvars; i++)
            if (!strcmp(ev.vars[i].name, lhs)) { slot = i; break; }
        if (slot < 0) { ev.ok = 0; break; }
        ev.vars[slot].val = v;
    }
    if (!ev.ok) {
        if (err && errcap) snprintf(err, errcap, "instr: statement evaluation failed near offset %u", (unsigned)ev.pos);
        return -1;
    }
    /* 4) object property order: obj["name"]=name; ... */
    int out = 0;
    size_t scan = ev.pos;
    while (out < ev.nvars && out < max_n) {
        const char* q = NULL;
        for (size_t i = scan; i + 2 <= slen; i++) {
            if (script[i] == '[' && script[i + 1] == '"') { q = script + i + 2; break; }
        }
        if (!q) break;
        size_t ns = (size_t)(q - script);
        size_t ne = ns;
        while (ne < slen && script[ne] != '"') ne++;
        if (ne >= slen) break;
        char key[32];
        size_t kl = ne - ns;
        if (kl >= sizeof key) kl = sizeof key - 1;
        memcpy(key, script + ns, kl);
        key[kl] = 0;
        scan = ne + 1;
        for (int i = 0; i < ev.nvars; i++) {
            if (!strcmp(ev.vars[i].name, key)) {
                snprintf(names[out], 32, "%s", ev.vars[i].name);
                vals[out] = ev.vars[i].val;
                out++;
                break;
            }
        }
        if (out >= ev.nvars) break;
    }
    if (out == 0) {
        /* no object build found: fall back to declaration order */
        for (int i = 0; i < ev.nvars && i < max_n; i++) {
            snprintf(names[out], 32, "%s", ev.vars[i].name);
            vals[out] = ev.vars[i].val;
            out++;
        }
    }
    if (out_n) *out_n = out;
    return out > 0 ? 0 : -1;
}

/* ------------------------------------------------------------------ redeem request builder */

int sharezip_cap_build_redeem(const char* challenge_json, long long now_epoch_ms, char** out_json, char* err,
                              size_t errcap) {
    if (out_json) *out_json = NULL;
    if (!challenge_json) { if (err && errcap) snprintf(err, errcap, "no challenge data"); return -1; }
    cJSON* root = cJSON_Parse(challenge_json);
    if (!root) { if (err && errcap) snprintf(err, errcap, "challenge JSON could not be parsed"); return -1; }
    cJSON* ch = cJSON_GetObjectItemCaseSensitive(root, "challenge");
    cJSON* cj = ch ? cJSON_GetObjectItemCaseSensitive(ch, "c") : NULL;
    cJSON* sj = ch ? cJSON_GetObjectItemCaseSensitive(ch, "s") : NULL;
    cJSON* dj = ch ? cJSON_GetObjectItemCaseSensitive(ch, "d") : NULL;
    cJSON* tj = cJSON_GetObjectItemCaseSensitive(root, "token");
    cJSON* ij = cJSON_GetObjectItemCaseSensitive(root, "instrumentation");
    const char* token = (tj && cJSON_IsString(tj)) ? tj->valuestring : NULL;
    const char* instr = (ij && cJSON_IsString(ij)) ? ij->valuestring : NULL;
    int c = (cj && cJSON_IsNumber(cj)) ? cj->valueint : 0;
    int s = (sj && cJSON_IsNumber(sj)) ? sj->valueint : 0;
    int d = (dj && cJSON_IsNumber(dj)) ? dj->valueint : 0;
    if (!token || !*token || c <= 0 || c > 1000 || s < 1 || s > 96 || d < 1 || d > 12) {
        cJSON_Delete(root);
        if (err && errcap) snprintf(err, errcap, "unexpected Cap challenge format");
        return -1;
    }

    char* script = NULL;
    size_t script_len = 0;
    char nonce[80] = "";
    char names[8][32];
    long long vals[8];
    int nstate = 0;
    unsigned long long* sols = NULL;
    int ret = -1;

    if (instr && *instr) {
        size_t rawlen = 0;
        unsigned char* raw = b64_decode(instr, &rawlen);
        if (!raw || rawlen == 0) {
            free(raw);
            if (err && errcap) snprintf(err, errcap, "instr: base64 decode failed");
            goto done;
        }
        script = inflate_raw_text(raw, rawlen, &script_len);
        free(raw);
        if (!script) {
            if (err && errcap) snprintf(err, errcap, "instr: deflate decode failed");
            goto done;
        }
        /* nonce: from  parent.postMessage({... nonce:"<hex>" ... */
        const char* np = strstr(script, "nonce:\"");
        if (np) {
            np += 7;
            size_t n = 0;
            while (np[n] && np[n] != '"' && n + 1 < sizeof nonce) { nonce[n] = np[n]; n++; }
            nonce[n] = 0;
        }
        if (!nonce[0]) {
            if (err && errcap) snprintf(err, errcap, "instr: nonce not found");
            goto done;
        }
        if (sharezip_instr_eval(script, script_len, names, vals, 8, &nstate, err, errcap) != 0) goto done;
    }

    sols = (unsigned long long*)calloc((size_t)c, sizeof *sols);
    if (!sols) { if (err && errcap) snprintf(err, errcap, "out of memory"); goto done; }
    {
        size_t tlen = strlen(token);
        char* seed = (char*)malloc(tlen + 32);
        char* salt = (char*)malloc((size_t)s + 2);
        char* tgt = (char*)malloc((size_t)d + 2);
        if (!seed || !salt || !tgt) {
            free(seed); free(salt); free(tgt);
            if (err && errcap) snprintf(err, errcap, "out of memory");
            goto done;
        }
        for (int i = 1; i <= c; i++) {
            int il = uint_to_dec((unsigned long long)i, seed + tlen);
            memcpy(seed, token, tlen);
            seed[tlen + il] = 0;
            cap_Z(seed, s, salt);
            seed[tlen + il] = 'd';
            seed[tlen + il + 1] = 0;
            cap_Z(seed, d, tgt);
            if (!cap_solve_one(salt, s, tgt, d, &sols[i - 1])) {
                free(seed); free(salt); free(tgt);
                if (err && errcap) snprintf(err, errcap, "cap proof-of-work %d/%d did not solve", i, c);
                goto done;
            }
        }
        free(seed); free(salt); free(tgt);
    }

    cJSON* body = cJSON_CreateObject();
    cJSON_AddStringToObject(body, "token", token);
    cJSON* sa = cJSON_CreateArray();
    for (int i = 0; i < c; i++) cJSON_AddItemToArray(sa, cJSON_CreateNumber((double)sols[i]));
    cJSON_AddItemToObject(body, "solutions", sa);
    if (nonce[0]) {
        cJSON* ins = cJSON_CreateObject();
        cJSON_AddStringToObject(ins, "i", nonce);
        cJSON* st = cJSON_CreateObject();
        for (int i = 0; i < nstate; i++) cJSON_AddNumberToObject(st, names[i], (double)vals[i]);
        cJSON_AddItemToObject(ins, "state", st);
        cJSON_AddNumberToObject(ins, "ts", (double)now_epoch_ms);
        cJSON_AddItemToObject(body, "instr", ins);
    }
    char* printed = cJSON_PrintUnformatted(body);
    cJSON_Delete(body);
    if (!printed) { if (err && errcap) snprintf(err, errcap, "out of memory"); goto done; }
    *out_json = printed;
    ret = 0;

done:
    free(script);
    free(sols);
    cJSON_Delete(root);
    return ret;
}

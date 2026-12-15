// In-process pthread_rwlock replacement for switchd.
//
// OpenSSL 3.5.x (shipped by the payload SDK) creates a pthread_rwlock for
// every SSL_CTX via CRYPTO_THREAD_lock_new(). On the console libkernel's
// pthread_rwlock_init starts failing after a workload of crawl/verify/cover
// requests (the kernel objects accumulate/fail; PS5 homebrew projects hit the
// same thing with OpenSSL 3.5.2). Once it fails, SSL_CTX_new fails and every
// new HTTPS handshake dies as curl "SSL connect error" (HTTP 0) - which is
// exactly the download failure seen on 12.20.
//
// switchd links with --wrap=pthread_rwlock_* so the OpenSSL calls never reach
// libkernel: the lock state lives in the pthread_rwlock_t word itself and is
// driven with GCC atomics only. No syscalls, nothing to exhaust.
#ifndef _GNU_SOURCE
#define _GNU_SOURCE
#endif
#include <pthread.h>
#include <errno.h>
#include <stdint.h>
#include <string.h>
#include <unistd.h>

#define RL_WRITER  0x40000000u
#define RL_WAITER  0x80000000u
#define RL_READERS 0x3FFFFFFFu

static inline uint32_t rl_load(pthread_rwlock_t* lock) {
    return __atomic_load_n((uint32_t*)(void*)lock, __ATOMIC_ACQUIRE);
}

static void rl_backoff(unsigned* spins) {
    (*spins)++;
    if (*spins < 2000) {
        __asm__ __volatile__("pause" ::: "memory");
    } else {
        usleep(100);
    }
}

int __wrap_pthread_rwlock_init(pthread_rwlock_t* lock, const pthread_rwlockattr_t* attr) {
    (void)attr;
    if (!lock) return EINVAL;
    memset(lock, 0, sizeof(*lock));
    return 0;
}

int __wrap_pthread_rwlock_destroy(pthread_rwlock_t* lock) {
    if (!lock) return EINVAL;
    __atomic_store_n((uint32_t*)(void*)lock, 0u, __ATOMIC_RELEASE);
    return 0;
}

int __wrap_pthread_rwlock_rdlock(pthread_rwlock_t* lock) {
    if (!lock) return EINVAL;
    uint32_t* w = (uint32_t*)(void*)lock;
    unsigned spins = 0;
    for (;;) {
        uint32_t v = __atomic_load_n(w, __ATOMIC_ACQUIRE);
        if (v & (RL_WRITER | RL_WAITER)) {
            rl_backoff(&spins);
            continue;
        }
        if (__atomic_compare_exchange_n(w, &v, v + 1, 1, __ATOMIC_ACQUIRE, __ATOMIC_RELAXED)) return 0;
        rl_backoff(&spins);
    }
}

int __wrap_pthread_rwlock_wrlock(pthread_rwlock_t* lock) {
    if (!lock) return EINVAL;
    uint32_t* w = (uint32_t*)(void*)lock;
    unsigned spins = 0;
    __atomic_fetch_or(w, RL_WAITER, __ATOMIC_RELAXED);
    for (;;) {
        uint32_t v = __atomic_load_n(w, __ATOMIC_ACQUIRE);
        if (v == RL_WAITER) {
            if (__atomic_compare_exchange_n(w, &v, RL_WRITER, 0, __ATOMIC_ACQUIRE, __ATOMIC_RELAXED)) return 0;
        }
        rl_backoff(&spins);
    }
}

int __wrap_pthread_rwlock_tryrdlock(pthread_rwlock_t* lock) {
    if (!lock) return EINVAL;
    uint32_t* w = (uint32_t*)(void*)lock;
    uint32_t v = __atomic_load_n(w, __ATOMIC_ACQUIRE);
    if (v & (RL_WRITER | RL_WAITER)) return EBUSY;
    if (__atomic_compare_exchange_n(w, &v, v + 1, 0, __ATOMIC_ACQUIRE, __ATOMIC_RELAXED)) return 0;
    return EBUSY;
}

int __wrap_pthread_rwlock_trywrlock(pthread_rwlock_t* lock) {
    if (!lock) return EINVAL;
    uint32_t* w = (uint32_t*)(void*)lock;
    uint32_t zero = 0;
    if (__atomic_compare_exchange_n(w, &zero, RL_WRITER, 0, __ATOMIC_ACQUIRE, __ATOMIC_RELAXED)) return 0;
    return EBUSY;
}

int __wrap_pthread_rwlock_unlock(pthread_rwlock_t* lock) {
    if (!lock) return EINVAL;
    uint32_t* w = (uint32_t*)(void*)lock;
    uint32_t v = __atomic_load_n(w, __ATOMIC_ACQUIRE);
    if (v & RL_WRITER) {
        __atomic_store_n(w, 0u, __ATOMIC_RELEASE);
        return 0;
    }
    for (;;) {
        if ((v & RL_READERS) == 0) return 0;
        if (__atomic_compare_exchange_n(w, &v, v - 1, 0, __ATOMIC_RELEASE, __ATOMIC_RELAXED)) return 0;
    }
}

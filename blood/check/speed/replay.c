/* Plays the calls that `run.mjs` wrote on the native library, and times them:
 *   cc -O2 -o replay check/speed/replay.c -ldl && ./replay ./libcore.so CALLS
 * A line per message: its number and the milliseconds of the best of its calls. A record is a mark (-2 opens a new
 * session, -1 only leads up to a message, else the message that is timed), a length, and that many bytes. */
#include <dlfcn.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <time.h>

static double now(void) {
	struct timespec t;
	clock_gettime(CLOCK_MONOTONIC, &t);
	return t.tv_sec * 1e3 + t.tv_nsec / 1e6;
}

int main(int count, char **args) {
	if (count < 3) return 2;
	void *lib = dlopen(args[1], RTLD_NOW);
	if (!lib) { fprintf(stderr, "%s\n", dlerror()); return 1; }
	uint64_t (*open_one)(void) = (uint64_t (*)(void))dlsym(lib, "core_open");
	void (*close_one)(uint64_t) = (void (*)(uint64_t))dlsym(lib, "core_close");
	uint32_t (*call)(uint64_t, const uint8_t *, uint64_t) = (uint32_t (*)(uint64_t, const uint8_t *, uint64_t))dlsym(lib, "core_call");
	uint32_t (*answer)(uint64_t, uint8_t *, uint64_t) = (uint32_t (*)(uint64_t, uint8_t *, uint64_t))dlsym(lib, "core_answer");
	FILE *in = fopen(args[2], "rb");
	if (!in || !open_one || !close_one || !call || !answer) return 1;
	uint64_t session = open_one();
	int32_t mark, timed = -1;
	uint32_t length;
	uint8_t *bytes = NULL, *said = NULL;
	size_t room = 0, said_room = 0;
	double best = 0, sum = 0;
	/* One send can be several calls: those of one mark in a row are added up. */
	int32_t before = -1;
	while (fread(&mark, 4, 1, in) == 1 && fread(&length, 4, 1, in) == 1) {
		if (length > room) bytes = realloc(bytes, room = length);
		if (length && fread(bytes, 1, length, in) != length) return 1;
		if (before >= 0 && mark != before) { if (best == 0 || sum < best) best = sum; sum = 0; }
		if (mark == -2 || (mark >= 0 && mark != timed)) {
			if (timed >= 0 && best > 0) printf("%d %.4f\n", timed, best);
			timed = mark == -2 ? -1 : mark;
			best = 0;
		}
		before = mark;
		if (mark == -2) { close_one(session); session = open_one(); continue; }
		double from = now();
		uint32_t n = call(session, bytes, length);
		if (n > said_room) said = realloc(said, said_room = n);
		answer(session, said, n);
		if (mark >= 0) sum += now() - from;
	}
	if (before >= 0 && (best == 0 || sum < best)) best = sum;
	if (timed >= 0 && best > 0) printf("%d %.4f\n", timed, best);
	close_one(session);
	return 0;
}

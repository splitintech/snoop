// Read one explicitly armed physical CoreMIDI source. Only the consumer thread writes to the pipe.
#include <CoreMIDI/CoreMIDI.h>
#include <mach/mach_time.h>
#include <poll.h>
#include <unistd.h>
#include <array>
#include <atomic>
#include <cassert>
#include <cerrno>
#include <charconv>
#include <cstdio>
#include <cstring>
#include <string>

struct Event {
    uint64_t time;
    uint8_t status, first, second;
};

class Stream {
    static constexpr size_t capacity = 8192;
    std::array<Event, capacity> events{};
    std::atomic<uint64_t> writeIndex{0}, readIndex{0};
    std::atomic_flag producing = ATOMIC_FLAG_INIT;
    uint8_t status = 0, first = 0;
    bool haveFirst = false;
public:
    std::atomic<uint64_t> origin{0};
    std::atomic<bool> gap{false};
    void parse(const uint8_t* data, size_t length, uint64_t time) {
        const auto start = origin.load(std::memory_order_acquire);
        if (!start || time < start) return;
        if (producing.test_and_set(std::memory_order_acquire)) { gap = true; return; }
        for (size_t i = 0; i < length; ++i) {
            const auto byte = data[i];
            if (byte >= 0xf8) continue;
            if (byte & 0x80) { status = byte < 0xf0 ? byte : 0; haveFirst = false; continue; }
            if (!status) continue;
            const bool shortMessage = (status & 0xe0) == 0xc0;
            if (!shortMessage && !haveFirst) { first = byte; haveFirst = true; continue; }
            const auto w = writeIndex.load(std::memory_order_relaxed);
            if (w - readIndex.load(std::memory_order_acquire) == capacity) { gap = true; break; }
            events[w % capacity] = {time, status, shortMessage ? byte : first, uint8_t(shortMessage ? 0 : byte)};
            writeIndex.store(w + 1, std::memory_order_release);
            haveFirst = false;
        }
        producing.clear(std::memory_order_release);
    }
    bool pop(Event& event) {
        const auto r = readIndex.load(std::memory_order_relaxed);
        if (r == writeIndex.load(std::memory_order_acquire)) return false;
        event = events[r % capacity];
        readIndex.store(r + 1, std::memory_order_release);
        return true;
    }
};

static void receive(const MIDIPacketList* list, void* context, void*) {
    auto& stream = *static_cast<Stream*>(context);
    const auto* packet = &list->packet[0];
    for (UInt32 i = 0; i < list->numPackets; ++i) {
        stream.parse(packet->data, packet->length, packet->timeStamp ? packet->timeStamp : mach_absolute_time());
        packet = MIDIPacketNext(packet);
    }
}
static bool number(const char* s, int& n) {
    const char* end = s + std::strlen(s);
    const auto parsed = std::from_chars(s, end, n);
    return parsed.ec == std::errc{} && parsed.ptr == end;
}
static bool matches(MIDIEndpointRef port, int source, int device) {
    SInt32 uid = 0, did = 0, offline = 0;
    MIDIEntityRef entity = 0;
    MIDIDeviceRef physical = 0;
    return port && MIDIObjectGetIntegerProperty(port, kMIDIPropertyUniqueID, &uid) == noErr && uid == source &&
        MIDIEndpointGetEntity(port, &entity) == noErr && entity && MIDIEntityGetDevice(entity, &physical) == noErr &&
        physical && MIDIObjectGetIntegerProperty(physical, kMIDIPropertyUniqueID, &did) == noErr && did == device &&
        (MIDIObjectGetIntegerProperty(physical, kMIDIPropertyOffline, &offline) != noErr || !offline);
}
static int probe() {
    Stream s;
    s.origin = 10;
    const uint8_t notes[] = {0x90, 60, 0xf8, 70, 60, 0, 0xd1, 19, 0xe2, 10, 65};
    s.parse(notes, sizeof(notes), 9);
    Event e{};
    assert(!s.pop(e));
    s.parse(notes, sizeof(notes), 14);
    assert(s.pop(e) && e.time == 14 && e.status == 0x90 && e.first == 60 && e.second == 70);
    assert(s.pop(e) && e.second == 0);
    assert(s.pop(e) && e.status == 0xd1 && e.first == 19);
    assert(s.pop(e) && e.status == 0xe2 && e.second == 65 && !s.pop(e));
    for (int i = 0; i < 8193; ++i) s.parse(notes, 4, 15);
    assert(s.gap);
    std::puts("Native MIDI parser, pre-arm cutoff and ring overflow verified");
    return 0;
}
int main(int argc, char** argv) {
    if (argc == 2 && !std::strcmp(argv[1], "--probe")) return probe();
    int source = 0, device = 0;
    if (argc != 3 || !number(argv[1], source) || !source || !number(argv[2], device) || !device) return 2;
    MIDIClientRef client = 0;
    if (MIDIClientCreate(CFSTR("Snoop armed capture"), nullptr, nullptr, &client)) return 3;
    MIDIEndpointRef endpoint = 0;
    for (ItemCount i = 0; i < MIDIGetNumberOfSources(); ++i) {
        auto candidate = MIDIGetSource(i);
        if (matches(candidate, source, device)) {
            if (endpoint) return 3;
            endpoint = candidate;
        }
    }
    Stream stream;
    MIDIPortRef port = 0;
    if (!endpoint || MIDIInputPortCreate(client, CFSTR("Capture"), receive, &stream, &port) ||
        MIDIPortConnectSource(port, endpoint, nullptr)) return 3;
    mach_timebase_info_data_t base{};
    mach_timebase_info(&base);
    const uint64_t start = mach_absolute_time();
    stream.origin.store(start, std::memory_order_release);
    auto us = [&](uint64_t t) { return static_cast<unsigned long long>((__uint128_t(t - start) * base.numer) / base.denom / 1000); };
    std::printf("ready %llu %u %u\n", static_cast<unsigned long long>(start), base.numer, base.denom);
    std::fflush(stdout);
    uint64_t sequence = 0;
    auto drain = [&] {
        Event e{};
        while (stream.pop(e)) std::printf("event %llu %llu %u %u %u\n",
            static_cast<unsigned long long>(sequence++), us(e.time), e.status, e.first, e.second);
    };
    bool stop = false;
    uint64_t checkedAt = start;
    std::string input;
    while (!stop && !stream.gap) {
        drain();
        std::fflush(stdout);
        const auto now = mach_absolute_time();
        if (us(now) - us(checkedAt) >= 250000) {
            checkedAt = now;
            if (!matches(endpoint, source, device)) { stream.gap = true; break; }
        }
        pollfd fd{STDIN_FILENO, POLLIN, 0};
        const int polled = poll(&fd, 1, 2);
        if (polled < 0) { if (errno == EINTR) continue; stream.gap = true; break; }
        if (!polled) continue;
        char bytes[128];
        const auto count = read(STDIN_FILENO, bytes, sizeof(bytes));
        if (count <= 0) { stream.gap = true; break; }
        input.append(bytes, static_cast<size_t>(count));
        size_t end;
        while ((end = input.find('\n')) != std::string::npos) {
            const auto command = input.substr(0, end);
            input.erase(0, end + 1);
            if (command == "stop") { stop = true; break; }
            int id = 0;
            if (!number(command.c_str(), id) || id < 1) { stream.gap = true; break; }
            drain();
            std::printf("mark %d %llu\n", id, us(mach_absolute_time()));
        }
        if (input.size() > 32) stream.gap = true;
    }
    const auto end = mach_absolute_time();
    stream.origin.store(0, std::memory_order_release);
    MIDIPortDisconnectSource(port, endpoint);
    MIDIPortDispose(port);
    drain();
    std::printf("%s %llu\n", stream.gap ? "gap" : "end", us(end));
    std::fflush(stdout);
    MIDIClientDispose(client);
    return stream.gap ? 4 : 0;
}

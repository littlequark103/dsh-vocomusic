// One offline track per process; 64-bit Windows, sfizz 1.2.3 C ABI.
// windres host.rc -O coff -o host.res
// gcc -std=c11 -Wall -O2 -s -static -municode -Wl,--no-insert-timestamp host.c host.res -o voco-sfizz.exe
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <stdio.h>
#include <stdint.h>
#include <stdbool.h>
#include <math.h>
#include <io.h>
#include <fcntl.h>

enum { rate = 48000, block = 512 };
typedef void *Synth;
typedef struct { uint32_t frame; uint8_t type, key; int16_t value; } Event;
typedef struct { uint32_t frames; float cents; uint32_t pathSize, textSize, count; } Header;
_Static_assert(sizeof(Header)==20 && sizeof(Event)==8, "Unexpected ABI");

static void require(bool ok, const char *message) {
    if (!ok) { fprintf(stderr, "sfizz: %s\n", message); exit(1); }
}
static void *receive(size_t size) {
    void *buf = calloc(1, size+1);
    require(buf && fread(buf, 1, size, stdin) == size, "incomplete track");
    return buf;
}
static void writeAll(HANDLE out, const void *buf, DWORD size) {
    DWORD written;
    require(WriteFile(out, buf, size, &written, NULL) && written==size, "WAV write failed");
}

int wmain(int argc, wchar_t **argv) {
    require(argc==2, "expected output path");
    wchar_t dll[32768];
    DWORD n = GetModuleFileNameW(NULL, dll, 32768);
    require(n>0 && n<32750 && wcsrchr(dll,L'\\'), "invalid module path");
    wcscpy(wcsrchr(dll,L'\\')+1,L"sfizz.dll");
    HMODULE lib = LoadLibraryExW(dll, NULL, LOAD_LIBRARY_SEARCH_SYSTEM32);
    require(lib!=NULL,"cannot load adjacent sfizz.dll");
#define API(ret, name, ...) ret (*name)(__VA_ARGS__) = (ret (*)(__VA_ARGS__))GetProcAddress(lib, "sfizz_" #name); require(name!=NULL, "missing " #name)
    API(Synth,create_synth,void);
    API(void,free,Synth);
    API(void,set_sample_rate,Synth,float);
    API(void,set_samples_per_block,Synth,int);
    API(void,set_num_voices,Synth,int);
    API(void,set_tuning_frequency,Synth,float);
    API(void,enable_freewheeling,Synth);
    API(bool,load_string,Synth,const char*,const char*);
    API(int,get_num_regions,Synth);
    API(void,send_note_on,Synth,int,int,int);
    API(void,send_note_off,Synth,int,int,int);
    API(void,send_pitch_wheel,Synth,int,int);
    API(void,render_block,Synth,float**,int,int);
    API(char*,get_unknown_opcodes,Synth);
    API(void,free_memory,void*);
    _setmode(_fileno(stdin),_O_BINARY);
    Header h;
    require(fread(&h,sizeof h,1,stdin)==1 && h.frames && h.frames<=1800*rate &&
            fabsf(h.cents)<=100 && h.pathSize && h.pathSize<=131072 && h.textSize &&
            h.textSize<=32000000 && h.count && h.count<=1500000, "invalid header");
    char *path=receive(h.pathSize), *text=receive(h.textSize);
    Event *events=receive(h.count*sizeof(Event));
    Synth s=create_synth();
    require(s!=NULL,"cannot allocate instrument");
    set_sample_rate(s, rate);
    set_samples_per_block(s, block);
    set_num_voices(s,128);
    enable_freewheeling(s);
    require(load_string(s,path,text) && get_num_regions(s)>0,"no playable regions; check samples");
    set_tuning_frequency(s,440.f*exp2f(h.cents/1200.f));
    char *unknown=get_unknown_opcodes(s);
    if (unknown && *unknown) fprintf(stderr,"Unknown opcodes: %.300s\n",unknown);
    if (unknown) free_memory(unknown);
    HANDLE out=CreateFileW(argv[1],GENERIC_WRITE,0,NULL,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,NULL);
    require(out!=INVALID_HANDLE_VALUE,"cannot create new WAV");
    // RIFF/WAVE, IEEE float stereo, including the fact chunk for non-PCM readers.
    uint32_t size=h.frames*8;
    uint32_t wav[]={0x46464952,size+48,0x45564157,0x20746d66,16,0x00020003,rate,rate*8,
                    0x00200008,0x74636166,4,h.frames,0x61746164,size};
    writeAll(out,wav,sizeof wav);
    float left[block],right[block],*channels[]={left,right},stereo[block*2], peak=0;
    uint32_t pos=0;
    for (uint32_t base=0;base<h.frames;base+=block) {
        uint32_t frames=h.frames-base<block?h.frames-base:block;
        while (pos<h.count && events[pos].frame<base+frames) {
            Event e=events[pos++];
            require(e.frame>=base && e.type<=2 && e.key<=127, "invalid MIDI packet");
            int delay=e.frame-base;
            if (e.type==1) {
                require(e.value>=-8192 && e.value<=8191,"invalid wheel");
                send_pitch_wheel(s,delay,e.value);
            } else if (!e.type) send_note_off(s,delay,e.key,0);
            else {
                require(e.value>0 && e.value<=127,"invalid velocity");
                send_note_on(s,delay,e.key,e.value);
            }
        }
        render_block(s,channels,2,frames);
        for (uint32_t j=0;j<frames*2;j++) {
            float v=channels[j&1][j/2];
            require(isfinite(v),"invalid sample");
            stereo[j]=v;
            if (fabsf(v)>peak) peak=fabsf(v);
        }
        writeAll(out,stereo,frames*8);
    }
    require(CloseHandle(out),"cannot close output");
    require(peak>1e-7f,"silent");
    printf("OK %u %d\n",h.frames,get_num_regions(s));
    free(s);
    return 0;
}

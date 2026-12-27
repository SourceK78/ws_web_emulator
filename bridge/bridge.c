/* A minimal libretro frontend around the WonderSwan core, for WebAssembly.
 *
 * The link port is joined to a real-time link: nothing is ever waited for but the
 * clock, and a byte lands one byte time after the emulation has come upon it. */
#include <stdlib.h>
#include <string.h>
#include <emscripten.h>
#include <libretro.h>
#include "mednafen/mednafen-types.h"
#include "mednafen/wswan/comm.h"

#define KEEP EMSCRIPTEN_KEEPALIVE
#define WIDTH 224
#define HEIGHT 144
#define BYTE_SLOW 3200              /* ticks per byte at 9600 baud */
#define BYTE_FAST 800               /* at 38400 */
#define OUT_MAX 64

/* Provided by the worker */
EM_JS(void, host_wait, (double tick), { Module.hostWait(tick); });
EM_JS(int, host_receive, (void), { return Module.hostReceive(); });
EM_JS(void, host_send, (int value), { Module.hostSend(value); });

static uint16_t picture[WIDTH * HEIGHT];
static int16_t sound[2 * 8192];
static size_t sound_frames;
static unsigned buttons;
static bool loaded;

static struct { uint64_t tick; uint8_t value; } out[OUT_MAX];
static unsigned out_count;
static bool incoming;
static uint64_t incoming_tick, free_at, grant;
static uint8_t incoming_value;

static retro_link_port_t *link_attach(unsigned port, const char *protocol, uint64_t clock)
{
   (void)protocol; (void)clock;
   return port == 0 ? (retro_link_port_t*)&grant : NULL;
}

static void link_detach(retro_link_port_t *port) { (void)port; }

static int link_peers(retro_link_port_t *port, unsigned *count)
{
   (void)port;
   *count = 2;
   return 0;
}

static bool link_send(retro_link_port_t *port, uint64_t tick, unsigned to, const void *data, size_t len)
{
   (void)port; (void)to;
   if (len != 1 || out_count == OUT_MAX)
      return false;
   out[out_count].tick    = tick;
   out[out_count++].value = *(const uint8_t*)data;
   return true;
}

static uint64_t link_advance(retro_link_port_t *port, uint64_t tick, uint64_t promise,
      uint64_t request, unsigned *wake)
{
   unsigned sent = 0;
   (void)port; (void)promise; (void)wake;

   host_wait((double)tick);
   while (sent < out_count && out[sent].tick <= tick)
      host_send(out[sent++].value);
   out_count -= sent;
   memmove(out, out + sent, out_count * sizeof(out[0]));

   if (!incoming)
   {
      int value = host_receive();
      if (value >= 0)
      {
         /* The wire carries one byte at a time */
         free_at        = (free_at > tick ? free_at : tick) +
                          ((Comm_Read(0xB3) & 0x40) ? BYTE_FAST : BYTE_SLOW);
         incoming_tick  = free_at;
         incoming_value = (uint8_t)value;
         incoming       = true;
      }
   }
   return grant = request;
}

static const void *link_peek(retro_link_port_t *port, uint64_t *tick, unsigned *from, size_t *len)
{
   (void)port;
   /* The core drops a byte that lands beyond the grant, e.g. in the next frame */
   if (!incoming || incoming_tick >= grant)
      return NULL;
   if (tick) *tick = incoming_tick;
   if (from) *from = 1;
   if (len)  *len  = 1;
   return &incoming_value;
}

static bool link_recv(retro_link_port_t *port, uint64_t *tick, unsigned *from, void *data, size_t *len)
{
   (void)port; (void)tick; (void)from; (void)data; (void)len;
   incoming = false;
   return true;
}

static bool environment(unsigned command, void *data)
{
   switch (command)
   {
      case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT:
         return *(const enum retro_pixel_format*)data == RETRO_PIXEL_FORMAT_RGB565;
      case RETRO_ENVIRONMENT_GET_INPUT_BITMASKS:
         return true;
      case RETRO_ENVIRONMENT_GET_LINK_INTERFACE:
      {
         struct retro_link_interface *link = (struct retro_link_interface*)data;
         link->interface_version = 1;
         link->attach   = link_attach;
         link->detach   = link_detach;
         link->peers    = link_peers;
         link->send_msg = link_send;
         link->recv_msg = link_recv;
         link->advance  = link_advance;
         link->peek     = link_peek;
         return true;
      }
      default:
         return false;
   }
}

static void video(const void *data, unsigned width, unsigned height, size_t pitch)
{
   unsigned y;
   if (data && width == WIDTH && height <= HEIGHT)
      for (y = 0; y < height; y++)
         memcpy(picture + y * WIDTH, (const uint8_t*)data + y * pitch, WIDTH * 2);
}

static size_t audio(const int16_t *data, size_t frames)
{
   size_t room = sizeof(sound) / 4 - sound_frames;
   size_t n    = frames < room ? frames : room;
   memcpy(sound + sound_frames * 2, data, n * 4);
   sound_frames += n;
   return frames;
}

static void audio_sample(int16_t l, int16_t r) { int16_t s[2]; s[0] = l; s[1] = r; audio(s, 1); }
static void poll_input(void) { }
static int16_t input(unsigned port, unsigned device, unsigned index, unsigned id)
{
   if (port || index || device != RETRO_DEVICE_JOYPAD)
      return 0;
   return id == RETRO_DEVICE_ID_JOYPAD_MASK ? (int16_t)buttons : (buttons >> id) & 1;
}

/* rom must stay valid until the call returns. Returns the sample rate, 0 = failed. */
KEEP int ws_load(const uint8_t *rom, int size)
{
   struct retro_game_info game = { "game.wsc", NULL, 0, NULL };
   struct retro_system_av_info info;
   retro_set_environment(environment);
   retro_set_video_refresh(video);
   retro_set_audio_sample(audio_sample);
   retro_set_audio_sample_batch(audio);
   retro_set_input_poll(poll_input);
   retro_set_input_state(input);
   retro_init();
   game.data = rom;
   game.size = size;
   loaded    = retro_load_game(&game);
   if (!loaded)
      return 0;
   retro_get_system_av_info(&info);
   return (int)info.timing.sample_rate;
}

KEEP void ws_run(unsigned held) { buttons = held; sound_frames = 0; retro_run(); }
KEEP void ws_reset(void) { retro_reset(); }
KEEP uint16_t *ws_picture(void) { return picture; }
KEEP int16_t *ws_sound(void) { return sound; }
KEEP int ws_sound_frames(void) { return (int)sound_frames; }
KEEP void *ws_save_data(void) { return retro_get_memory_data(RETRO_MEMORY_SAVE_RAM); }
KEEP int ws_save_size(void) { return (int)retro_get_memory_size(RETRO_MEMORY_SAVE_RAM); }

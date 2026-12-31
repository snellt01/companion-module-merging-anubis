# companion-module-merging-anubis

A [Bitfocus Companion](https://bitfocus.io/companion) module for the
Merging Anubis in the Music mission: mixer faders, mutes, solos, pan, bus
master, dim, mono and the preamps, with buttons that show the Anubis's
current state.

It talks to the Anubis the way the Anubis's own web UI does: over CometD
(Bayeux) on `http://<anubis>/cometd`, sending only the messages the web UI
itself sends. Unlike OSC, every change comes back on that connection,
including changes made on the unit, in the web UI or over OSC, so button
states stay correct.

**Status:** reads the Anubis and shows its state as variables and button
feedbacks, controls the mixer's strips (mute, solo, fader, pan), buses
(master, mute, dim, mono, ref, SoundID profile), talkback (talk to a cue
bus, talk to all, source), C > M (a cue bus on the monitors), M > C
(the monitor mix to a cue bus), preamps (input type, gain, 48 V,
pad/boost, phase, low cut, cut, lock), a channel's EQ (on/off, link,
each band's type, frequency, gain, Q, in/out) and dynamics (on/off, link,
makeup, auto makeup, key input; gate, compressor and limiter in/out,
threshold, ratio, attack, release), a bus's EQ (up to 12 bands) and
dynamics, snap recall
onto a channel (EQ, dynamics, de-esser) and identify, shows levels, clips and gain
reduction (dynamics and de-esser) of the mixer and the analogue I/O, with
peak holds, when its meters are turned on (off by default), publishes the
mixer's inputs in on-screen order, and offers presets. Tested on a real Anubis in the Music mission, on
firmware `2.1.1-RL-26Q4-20261119.2` and, up to 0.3.0,
`2.0.0-RL-26Q2-20260605.2`. Not
tried yet on 2.1.1 (they passed on 2.0.0): a bus's dim, mono, reference
level and SoundID, C > M and M > C, 48 V, pad / boost, preamp lock, and the
pan of a strip that isn't a linked pair. Started from
Bitfocus's `companion-module-template-ts` (commit `e0d42b7`).

See [HELP.md](./companion/HELP.md) for users and [LICENSE](./LICENSE)
(MIT).

## How it works

| File                                                                       | Does                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/bayeux.ts`                                                            | CometD client over long-polling. Sends the protocol's join, poll and leave messages, and publishes writes on `/service/ravenna/settings` only if they pass `writes.ts`'s allowlist, one at a time beside the long poll                                                                                                                                                          |
| `src/writes.ts`                                                            | The fixed list of writes, each built as the web UI builds it after checking the target exists and the web UI would allow it; plus the allowlist of paths and fields checked before publishing                                                                                                                                                                                   |
| `src/anubis.ts`                                                            | Joins the feed, reads the whole state with one `GET /API/get_device_status:$`, then applies each `{path, value}` change pushed on `/ravenna/settings`. Starts again after 5 s if anything fails. Writes only while connected and in the Music mission, through `outbox.ts`                                                                                                      |
| `src/outbox.ts`                                                            | Writes on their way: one waiting per control, latest wins, one sent at a time, each control at most every 50 ms; waits up to 2 s for each to come back. Until then it holds the state as it is about to be, which steps and toggles count from                                                                                                                                  |
| `src/tree.ts`                                                              | Applies a change to the stored state: the three path forms the Anubis uses. Lists kept by id (strips, sends, inputs, buses) merge by id, as the Anubis sends only the items that changed; when such a list adds or leaves out items, `anubis.ts` reads the whole state again a second later                                                                                     |
| `src/model.ts`                                                             | Strips (in on-screen order, linked pairs), buses and preamps, by the Anubis's own ids                                                                                                                                                                                                                                                                                           |
| `src/meters.ts`                                                            | Meters, only when the connection's meter options are on: levels and clips of strips and buses (`/ravenna/monitoring_meters`) and analogue I/O (`/ravenna/meter`), gain reduction of dynamics (`dB(in) − dB(out) + makeup`) and de-essers; keeps each meter's last minute so any peak hold up to 60 s can be read; draws the bars for the `level_meter` and `gr_meter` feedbacks |
| `src/meter-use.ts`                                                         | Which meters the buttons read, so that the Anubis is asked for them only while some button does                                                                                                                                                                                                                                                                                 |
| `src/talkback.ts`                                                          | What a TALK key sends on press and release: a tap latches, a hold talks only while held; and which buses still need talkback turned off after a dropped connection                                                                                                                                                                                                              |
| `src/selection.ts`                                                         | The selected input the ▲ / ▼ keys step through (connected inputs, on-screen order), kept in the module only; resolves the "Selected input" strip choice                                                                                                                                                                                                                         |
| `src/variables.ts`, `src/feedbacks.ts`, `src/actions.ts`, `src/presets.ts` | What Companion shows and offers: variables, feedbacks, actions (each built through `writes.ts`) and ready-made buttons                                                                                                                                                                                                                                                          |
| `src/processing.ts`                                                        | The settings of each EQ and dynamics, one at a time, for the value feedbacks `channel_value` and `bus_value`                                                                                                                                                                                                                                                                    |
| `src/__tests__/`                                                           | Tests, with a pretend Anubis (`fake-anubis.ts`) serving a trimmed, anonymised copy of the real state                                                                                                                                                                                                                                                                            |

Variables and feedbacks address strips by id, so moving strips on the
Anubis doesn't change what a button shows. `strip_<id>_*` variables are
for the MIXER bus, `strip_<id>_bus<B>_*` for the others; the feedbacks
take any bus.

### Meter bars: how they work, and why they're drawn here

The level bar (`level_meter`) and the gain-reduction bar (`gr_meter`) are
**advanced feedbacks that return an image**. Companion's guidelines
discourage that: they recommend its own gauge element, and say advanced
feedbacks will probably be removed in a later major version of the module
API. It is a deliberate exception, because the meters are central to what
this module is for.

**How:** the Anubis pushes every meter ten times a second. The module keeps
the last minute of readings for each one, works out the level, peak and
clip, and draws the bar as a small bitmap, only as big as the bar itself.
Companion places it over the button and leaves the text alone. Nothing is
drawn unless the connection's meter options are on, and a bar disappears
when the pushes stop for 2 seconds, so an old level never looks live.

**Why not a gauge** (checked against module API 2.2): a gauge shows one
value with one marker, at that value. A meter here shows, in a few pixels:

- both sides of a pair or stereo bus, with gain reduction beside them
- a peak line separate from the level, with a hold time each button can set
- a clip mark at the end of the bar while a clip is held
- on a button that follows it, the post-fader level on a chosen bus

Something close could be stacked from several gauges, each fed by a value of
its own, but only on layered buttons, and every meter button would have to
be put together that way. One feedback does it all on any button, simple
ones and Companion's simple presets included.

**If advanced feedbacks go:** the drawing (`src/meters.ts`) doesn't depend
on them. A value feedback can return the same picture as a PNG data URI for
an image element to show. That means encoding a PNG for each bar on each
push, and setting up every meter button again, so it waits until it's
needed.

## Safety

Nothing this module sends may corrupt the Anubis or make it work in a way
it isn't designed to. So the module:

- Sends only messages the Anubis's web UI sends, built the same way, from
  a fixed list. There is no "set any value" action.
- Never sends reboot, save, shutdown, factory reset, delete or clear
  commands, or anything under `/commands/`. The only action (`$.actions.*`)
  it sends is a snap recall (`recall_from_subset`) onto a channel's EQ,
  dynamics or de-esser; it never stores, renames or deletes a snap.
- Sends nothing when it connects, not even the UI's request for the full
  state; it reads the state with GET requests instead. The one exception:
  when talkback this module turned on should have been turned off while
  the connection was down (a TALK key let go), it turns it off once it is
  back, so no mic is left open. Never talkback started elsewhere, or on a
  different Anubis, or before Companion restarted. A talk-off that got
  lost while the connection stayed up is sent again, up to five times.
- Writes only in the Music mission. In any other it shows a warning and
  refuses every action that would send something.
- Refuses any strip, bus, preamp or setting that isn't in the Anubis's
  current state, and keeps values inside the ranges the Anubis reports.
- Sends continuous controls (faders, pan, gain) at most every 50 ms, like
  the web UI, and checks each change against what the Anubis reports back.
- Respects the preamp lock, and offers 48 V and other preamp settings only
  where the Anubis says the preamp has them.
- Receives meters only when the connection's meter options are on (off by
  default): the Anubis sends every meter to every client that asks, 10
  times a second, at a cost in its CPU for each client and each meter
  stream. Peak holds and their reset are the module's own: it never sends
  the Anubis's own meter-hold reset.
- Logs a warning when the Anubis's firmware isn't one it was tested on
  (`2.1.1-RL-26Q4-20261119.2`, `2.0.0-RL-26Q2-20260605.2`).

## Development

Node 26 and Yarn 4 (through corepack):

```bash
corepack yarn install   # also sets up the pre-commit hook
corepack yarn build     # compile to dist/
corepack yarn dev       # compile on every change
corepack yarn lint
corepack yarn test      # vitest, against the pretend Anubis
corepack yarn package   # build the .tgz Companion imports
```

The connection tests fail if the module sends the pretend Anubis anything
but the protocol's own messages.

`.yarnrc.yml` turns off dependency install scripts and only installs
package versions at least three days old.

## To do

- [x] Watch linking, unlinking, expanding and collapsing a pair on a real
      unit: the module followed each change (replayed through its code),
      and the tests use the messages the unit sent.
- [x] Test the talkback actions on a real unit (talk to a cue bus, talk
      to all, source): all worked; several publishes at once made the
      unit close a connection, so publishes now go one at a time.
- [x] Test the TALK presets from Companion on a real unit: a tap
      latches, a hold talks only while held.
- [x] C > M (a cue bus on the monitors): tested on a real unit, on
      and off, each confirmed.
- [x] Check what the unit's own talk button reports. ✅ 2026-11-10
- [x] Check whether C > M turns talkback off: it doesn't, on the cue bus
      put on the monitors or another. The `talking_to_cue` the unit
      re-sends on every cue return strip is each strip's current state.
- [x] Test SoundID on a real unit (on, switch profile, off): each came
      back, with the EQ count taking and freeing 10.
- [x] An "input disconnected" feedback (mute, solo and pan are refused
      while an input is disconnected), with a `_connected` variable;
      the strip presets turn grey.
- [x] An identify action, feedback and variable (the write was tested on
      a real unit when the API was decoded).
- [x] M > C and M > C ALL (the monitor mix to a cue bus), written to the
      cue bus's first return strip as the web UI does.
- [x] Test M > C and M > C ALL on a real unit: on and off, and that M > C
      on the cue bus C > M has put on the monitors takes it off them.
      Done 2026-12-12 with the module's own code, all three cases as
      intended (`device-decoding/merging-anubis-companion.md`, and the
      web-api doc after the M > C description).
- [x] Publish the mixer's inputs as shown (on-screen order, linked pairs
      once, short names) as variables, so pages can follow the Anubis.
- [x] Step through the inputs: a module-side selected input (▲ / ▼
      action, `selected_input_*` variables, "Selected input" as a strip
      choice in the strip actions and feedbacks) and presets for it.
      Nothing is sent to the Anubis to select.
- [x] Re-send every variable value after the definitions change (strips
      moved, linked or renamed): Companion clears the values, and only
      changed ones were being sent, leaving the rest blank.
- [x] Snap recall: an action with the snap (EQ, dynamics, de-esser;
      stored slots only, de-esser only with its licence) and the channel
      (music and DAW inputs, a linked pair once) as dropdowns, sending
      `recall_from_subset` as the web UI does. No "snap loaded" feedback:
      the Anubis keeps no record of which snap a channel last had, so
      it can't be read from the unit (user's decision, 2026-12-12).
- [x] Test snap recall from the module on a real unit: an EQ snap onto
      a linked pair took, and recalling the factory reset snap undid it
      (2026-12-12).
- [x] Check what the unit reports for the right-hand side of a linked
      pair after a snap recall: the partner takes the snap, but the unit
      sends only its `enabled`, not its new bands, so the module's copy
      keeps the old ones. Nothing the module shows depends on them.
- [x] Channel processing: EQ and dynamics on/off (`{enabled}` on the
      input's block; refused when the mixer reports none left), the
      compressor and limiter in or out (`{bypass}`) and their threshold
      (`{threshold}` on `dynamics_bands[2]` / `[3]`, set or step, in the
      web UI's ranges), with a feedback and `strip_<id>_eq`, `_dynamics`,
      `_comp`, `_lim`, `_comp_threshold`, `_lim_threshold` variables.
- [x] Test the channel processing actions on a real unit: EQ and
      dynamics on/off, compressor and limiter in/out and threshold steps
      (including the stop at 0 dB), from Companion keys and dials on a
      silent linked pair. The unit and the partner followed every write,
      and the variables followed within about 55 ms.
- [x] All of a channel's EQ and dynamics settings the web UI has (0.4.0),
      as categorised actions (EQ, Dynamics (Global / Gate / Compressor /
      Limiter); the Expander actions were taken out again, see bus
      dynamics below), with the feedback and variables; 0.3.0's
      four processing actions are moved by an upgrade script. Links and
      a linked pair's key input are written to both sides, as the web UI
      does. A send's `solo_safe` is left out: the web UI never writes it.
      Frequency, Q, ratio, attack and release step along the web UI
      knob's own log scale (100 steps for its whole travel), and are
      rounded as the knob rounds them.
- [x] Test the 0.4.0 EQ and dynamics settings on a real unit, on a silent
      linked pair, each change undone: every setting set and stepped,
      every write confirmed, the web server answering after each, and the
      unit's state the same as before afterwards. Found there: the Anubis
      stores ratios as 32-bit floats (4.2 reads back as 4.1999998), which
      the module now compares within a tolerance.
- [x] Bus EQ (0.4.0, user 2026-12-14: "add up to 12 bands"): every bus's
      EQ on/off and its bands' in/out, type, frequency, gain and Q, and on
      MIXER, MIXER-ALT and the cue buses ADD / REMOVE BANDS (4, 8 or 12),
      sent as the web UI sends it (the whole band list, the kept bands
      unchanged); feedback and variables. Every EQ and dynamics action now
      also keeps to what the web UI lets you change at the time (band
      controls only while the section is on, no gain on a cut, Q only on a
      peak, ratio/attack/release only while the band is in).
- [x] Test bus EQ, and ADD / REMOVE BANDS, on a real unit: on an unused
      cue bus, every setting and 4 → 8 → 12 → 4 bands, each write
      confirmed and the unit's state the same as before afterwards. Each
      four bands take two of the mixer's EQs, so adding needs two free.
- [x] Bus dynamics (0.4.0, user 2026-12-14: "add bus compression"): on
      every bus but REVERB, as the web UI (the DYNAMICS bus: settings
      only, it's always on; user: "Yes include it"): on/off, makeup, auto makeup, and the gate,
      compressor and limiter in/out, threshold, ratio, attack, release;
      feedback and variables. Turning them on needs two free dynamics and
      a post-FX master gain, as in the web UI. The expander's writes were
      taken out, for channels too: the web UI has no expander control.
- [x] Test bus dynamics on a real unit: on an unused cue bus, every
      setting set and stepped, each write confirmed, the web server
      answering after each, and the unit's state the same as before
      afterwards. A bus's dynamics take two of the mixer's dynamics and
      one of its five post-FX master gains. The DYNAMICS bus: only its
      compressor threshold stepped and put back (its attack, release and
      ratio are stored outside the web UI's ranges, so they couldn't be
      put back).
- [x] Sending, reviewed and fixed (0.4.1): every step of a dial counts
      (steps count from the last value sent, not the last reported);
      nothing piles up when the Anubis is slow to acknowledge; an older
      value can't overtake a newer one; a value overtaken by a newer one
      isn't logged as lost; nothing is written outside the Music mission,
      and its warning clears by itself; a stopped connection reports
      nothing more; talkback let go while disconnected is turned off on
      reconnecting.
- [x] Closer to Companion's guidelines (0.5.0): module API 2.2 (needs
      Companion 5.1); levels as numbers, with `_gain_text` beside them for
      showing; EQ and dynamics settings as value feedbacks instead of over
      a thousand variables; "Learn" on the actions that set a value; dial
      presets; presets as templates. Not discovery on the network: the
      Anubis doesn't advertise itself over mDNS.
- [x] Try 0.4.1 on a real unit: fast dial turns, two dials at once, and a
      TALK key let go while the connection is cut. Done 2026-12-28 with the
      module's own code, not from Companion: every dial landed on the exact
      level. Found there, and fixed: a talk-off whose answer was lost was
      remembered after it had worked, so the next reconnection could turn
      off talkback someone else had started.
- [x] Try 0.5.0's template presets, dials and Learn from Companion on a
      real unit (2026-12-31, with 0.6.1): template keys and the strip, bus
      and preamp dials (turned both ways, the strip and bus ones pushed)
      each changed the unit and were put back; Learn filled in fader,
      master, preamp gain, EQ frequency and the fader feedback's level, and
      kept a strip given as an expression. An expression below a fader's
      range went to the bottom.
- [x] Meters on demand and fewer variables (0.6.0, user 2026-12-28), as
      Bitfocus's ATEM module does it: the Anubis is asked for its meters
      only while a button uses one (`src/meter-use.ts`); readings are value
      feedbacks (`level_value`, `gr_value`), not variables; `_dim` and
      `_mono` only for buses that have those buttons. The levels and pans
      on other buses stay variables: other mixer modules do the same, and
      they change only when someone changes them.
- [x] Try 0.6.0 on a real unit (firmware 2.1.1, 2026-12-28): both meter
      streams start and stop while connected, with nothing lost or
      reconnected; level, gain-reduction and `channel_value` readings
      checked on buttons in Companion.
- [x] Reviewed against Companion's module guidelines (2026-12-31): number
      options in actions limit an expression to their range instead of the
      action being skipped; the options that show or hide others can't be
      expressions; an action stops waiting after 4.5 s (Companion allows
      5 s) while its write carries on.
- [ ] Decide whether "Strip: fader level" should lose its "At or above /
      Below" choice for Companion's own Invert, as the guidelines advise
      (needs an upgrade script; inverted, it's also true for a strip that
      isn't there).
- [ ] When Companion 5.2 (module API 2.3) is out: export `ConfigFields`,
      and give the template presets' local variables an `input`.
- [x] Place the new meter presets in Companion (2026-12-31): strip, bus,
      analogue output and gain reduction each showed its name, value, peak
      and bar. Nothing was playing, so the bars were empty.
- [ ] Check what units the DYNAMICS bus stores its attack and release in
      (it holds 2 and 200, outside the web UI's µs ranges): turn its
      attack knob in the web UI once, with nothing playing, and read back
      the stored value.
- [ ] De-esser controls (on/off, link, threshold, range, frequency, Q,
      split, listen), only on a unit with Merging's de-esser licence
      (`deesser_authorized`), as the web UI shows it. Snap recall already
      covers de-esser snaps there.
- [ ] Decide whether to read the state again after a snap recall on a
      linked pair, so the stored copy matches the unit.
- [x] Gain-reduction meters (opt-in connection option, off by default):
      `gr_<strip|bus>_<id>` and `_peak` variables, to 0.1 dB with a peak
      hold, for each strip and bus with dynamics on. Checked against a
      real unit's state and meters, read only (2026-12-12).
- [x] All metering (2026-12-13): levels and clips for every shown strip
      (each side of a pair) and bus, de-esser gain reduction, and the
      analogue inputs and outputs (a second opt-in option); peak hold set
      per connection (0–60 s) or per button; a reset action; level and
      clip feedbacks and presets. Tested on a real unit, read only, and
      from Companion buttons.
- [x] Check de-esser gain reduction with a de-esser working: checked on
      a real unit (wideband and split-band), the module matched
      `dB(in) − dB(out)`; the Anubis sends a de-esser's meters only
      while it's on. Shown only with the de-esser licence
      (`deesser_authorized`), as the web UI does.
- [x] Before committing the metering, tested on a real unit and
      Companion: peak hold 0, 2 and 60 s and the reset key; meters off,
      mixer-only and on again (nothing received while off); the
      connection cut for 30 s and restored (it reconnected; meters now
      go blank after 2 s without pushes instead of freezing); a strip's
      dynamics turned on by a snap recall (its GR variable came and went);
      EQ and dynamics snap recall from Companion keys on firmware 2.1.1.
- [x] Gain reduction beside the level bars on one button (`withGr` on
      the level bar, on in the presets): checked on a real unit, MIC 1's
      GR peak showed beside its level (2026-12-13).
- [x] Post-fader option on the level bar (strips): the strip's level
      plus its fader on a chosen bus, as the Anubis's web UI works it
      out. Checked on a real unit against the pre-fader bar of the same
      strip (fader −20.7 dB, the bar ~20 dB lower; 2026-12-13).
- [ ] Watch a meter clip on a real unit (the clip bit, red text, the
      bar's clip end): nothing has clipped in any test so far.
- [ ] Check bus gain reduction, and a linked pair's, while they are
      reducing (only 0 dB seen so far).
- [x] Choose the gain-reduction display: the `gr_meter` bar (it can hold
      peaks per button), in red; the layered gauge preset was removed.
      Meter presets put a narrow bar (8%) up the right side.
- [ ] Decide whether to move the CometD client to WebSocket (left for
      later, 2026-12-13): over
      long-polling, each meter push ends the poll, so the meters cost
      about 10 HTTP requests a second. A real unit accepts WebSocket, but
      still answers a `/meta/connect` with each push, and a short
      comparison and a 12-hour one showed no CPU saving on the unit; the
      only gain is fewer HTTP requests from Companion. If done: ignore non-JSON frames (a unit once sent an
      HTML 400 page first) and close the socket only after the
      `/meta/disconnect` reply (closing at once left the client counted
      for about 45 s).
- [ ] Strip groups: group fader, mute and solo.
- [ ] Decide whether recalling the Anubis's mixer presets
      (`load_from_preset`) belongs in the module: it changes the whole
      mixer at once.
- [ ] Optional: submit to Bitfocus so it's listed in Companion.

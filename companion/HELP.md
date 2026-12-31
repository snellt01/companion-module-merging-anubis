## Merging Anubis

Controls a Merging Anubis in the **Music mission** through its web API:
mixer faders, mutes, solos and pan, bus master, mute, dim and mono,
SoundID Reference on the monitor and cue buses, talkback, C > M (a cue
bus on the monitors) and M > C (the monitor mix to a cue bus), the
preamps, a channel's EQ (on/off, link, each band's type, frequency, gain and Q), a channel's dynamics (on/off, link, makeup, auto makeup, key input, and the gate, compressor and limiter: in or out, threshold, ratio, attack, release), a bus's EQ (on/off, up to 12 bands on MIXER, MIXER-ALT and the cue buses) and dynamics (on/off, makeup, auto makeup, gate, compressor, limiter), snap recall onto a channel, and identify. Buttons show the Anubis's current state, whether a
change was made in Companion, on the unit, in its web UI or over OSC.

Strips, buses and preamps can all be changed from buttons, but only where
the Anubis's own web UI would let you change them.

Needs Companion 5.1 or later.

### Configuration

- **IP address or hostname** of the Anubis. Companion must be able to
  reach its web UI (port 80).
- **Mixer meters** (off by default): receive the mixer's meters: the
  level and clip of each strip and bus, and how much each dynamics and
  de-esser in use is reducing the level (de-essers only with the Anubis's
  de-esser licence, as its web UI shows them only then). The Anubis sends all its meters,
  10 times a second, to every client that asks, which costs it a little
  CPU for each one. With this on, the module asks for them only while a
  button uses a meter. A button on any page counts, whether or not it's
  showing; the meters stop a few seconds after the last one is removed.
- **Analogue I/O meters** (off by default; with the mixer meters on): also
  receive the router's meters, for the levels of the analogue inputs (the
  preamps, before the mixer) and outputs (line outs, headphones). A second
  stream from the Anubis, with its own CPU cost, and also asked for only
  while a button uses one of them.
- **Peak hold** (seconds, 0 to 60, default 2; 0 is no hold): how long a
  peak stays before it falls back, and how long a clip shows. Each meter
  button can set its own instead.

Changing any of these settings reconnects to the Anubis, so every peak
and clip hold starts again. If the meters stop arriving for 2 seconds (the
connection dropped), every meter reading and bar goes blank until they
come back, rather than showing the last level as if it were live.

### When the connection drops

- Buttons keep the last state the Anubis reported, and Companion puts a
  small red warning triangle in the top right corner of every button that
  uses this connection until it is back. The triangle is Companion's own:
  if you don't see it, turn on status icons in Companion's settings, or
  for one button in its canvas properties. A button that only shows a
  variable, with no action or feedback of this connection, doesn't get one.
- Actions are refused, with a line in the log.
- If a TALK key is let go while the connection is down, talkback is turned
  off as soon as the connection is back. Only talkback this module turned
  on is, and not if Companion itself was restarted meanwhile.
- If turning talkback off fails while the connection stays up, the module
  tries again every few seconds, up to five times.
- An orange triangle means the Anubis isn't in the Music mission. Nothing
  is sent to it until it is.

### Feedbacks

- **Strip: muted / solo**: a strip on a chosen bus. A linked pair shown
  as one strip on the Anubis (e.g. "Stream-L + Stream-R") is one choice.
  The strip can be **Selected input**: whichever input the ▲ / ▼ keys
  have chosen (as in the strip fader level and input disconnected
  feedbacks).
- **Strip: fader level**: a strip's fader on a chosen bus is at or
  above, or below, a level in dB (to a tenth; -144.5 is -inf). A linked
  pair shown as one strip uses its shared fader.
- **Bus: muted / dimmed / mono / a strip is soloed**. The MIXER bus mute
  is the main mute in the Anubis's web UI.
- **Bus: SoundID**: SoundID Reference is on for a monitor or cue bus,
  with any profile or a chosen one.
- **Preamp: setting is on**: 48 V, pad, boost, phase invert, low cut, cut
  or locked.
- **Preamp: input type**: mic, line or instrument.
- **Talkback: talking to a cue bus / to any cue bus**, and **Talkback:
  source** (a strip is the talkback's input).
- **Cue bus: on the monitors (C > M)**: a chosen cue bus is the one on
  the monitors.
- **Cue bus: monitor mix sent to it (M > C)**, and **M > C on for any
  cue bus** (for an M > C ALL button).
- **Channel: EQ or dynamics on, linked or in**: a channel's EQ or
  dynamics section is on or linked, one of its EQ bands or its gate,
  expander, compressor or limiter is in, auto makeup is on, or a key
  input is set. A band can be in while its section is off; it then does
  nothing.
- **Bus EQ: on, or a band in**: a bus's EQ is on, or one of its bands
  (1–12) is in. A band the EQ doesn't have is never in.
- **Bus dynamics: on, a band in, or auto makeup**: a bus's dynamics are
  on, its gate, expander, compressor or limiter is in, or auto makeup is
  on (every bus but REVERB; the DYNAMICS bus is always on).
- **Channel** and **Bus: value of an EQ or dynamics setting**: not a
  colour but a value, for a local variable of the button (see
  "Showing an EQ or dynamics setting").
- **Strip: input disconnected**: the strip's input isn't connected. The
  Anubis then refuses its mute, solo and pan, and its web UI greys them
  out; the strip presets turn grey.
- **Anubis: identify on**.
- **Meters: level bar** (with the meters on): a strip's, bus's or
  analogue connector's level, one bar for each side of a pair or stereo
  bus: green, yellow above -18 dBFS, red above -6, a white line at the
  peak, and red at the far end while a clip is held. Choose the meter,
  the range in dB below 0 dBFS (default 60), the position (up the right
  side, or along the bottom) and the bar's size (default 8% of the
  button, so the text keeps the rest). **Gain reduction beside it** (on
  by default): when the strip or bus has its dynamics (or de-esser) on,
  a red gain-reduction bar for each stands just inside the level bars,
  growing down from the top, with its own range (default 20 dB).
  **Strip level: pre- or post-fader.** The Anubis meters a strip at its
  input, before EQ, dynamics, fader and mute (pre-fader, the default).
  Post-fader adds the strip's fader on a chosen bus, worked out the way
  the Anubis's own web UI shows it: no EQ, dynamics, pan or mute in it,
  and off below -72 dB or where the strip isn't on that bus. The bus can
  be an expression, so the meter can follow a page's bus choice. Bars
  only: the level values stay pre-fader.
- **Meters: gain-reduction bar** (with the meters on): a strip's or bus's
  dynamics, or a strip's de-esser, as a bar growing down from the top
  (or leftwards along the bottom) as gain reduction rises, red, with a
  white line at the peak. Choose the
  strip or bus, the range in dB (default 20), the position and the size.
- **Meters: clipped** (with the meters on): a strip, bus or analogue
  connector clipped (either side of a pair) within the peak hold. By
  default it turns the button's text red; the level presets use it so
  their readings go red while a clip is held.
- **Meters: level as a value** and **Meters: gain reduction as a value**
  (with the meters on): not a colour but a value, for a local variable of
  the button (see "Showing a meter reading").

The meter feedbacks can each have their **own peak hold** (0 to 60
seconds) instead of the connection's, so one button can hold peaks for
10 seconds while another shows no hold. On a layered button the bars
need somewhere to go: add an Image element to the button, then in the
bar feedback's style, set that element's image to the feedback's image
(the meter presets come with this done).

### Variables

Numbers in the names are the Anubis's own ids (MIC 1 is 1000, MIC 2 is
1001, the MIXER bus is 0); the variables list shows which is which.

- `inputs`, `input_names`, `input_count`: the mixer's inputs as the
  Anubis shows them, in its on-screen order: strips with a fader (music
  and DAW inputs, effect returns), a linked pair shown as one strip
  once. `inputs` is a list of strip ids and `input_names` a list of
  short names in the same order (a pair "Mac-L" and "Mac-R" is "Mac",
  "LINE 1" and "LINE 2" is "LINE 1/2"). They follow the Anubis when
  strips are moved, renamed, linked or unlinked, so a page that steps
  through the inputs can use them in expressions instead of a fixed
  list (`input_count` is where to wrap round).
- `connected_inputs`, `connected_input_names`, `connected_input_count`:
  the same, leaving out inputs that aren't connected (a linked pair is in
  while either side is), for pages that skip unused inputs.
- `selected_input` (strip id), `selected_input_name`,
  `selected_input_number` (its place among the connected inputs, from 1;
  empty while it's disconnected), `selected_input_gain` (on MIXER) and
  `selected_input_connected`: the input the ▲ / ▼ keys have chosen
  (**Selected input: step**). Until one is chosen, the first connected
  input.
- `input_<n>_id` and `input_<n>_name`: the same, one variable each, for
  the input at on-screen position `n` (from 1)
- `strip_<id>_name`, `_label` (a short name, the same for both sides of a
  linked pair: "Stream"), `_gain` (fader on MIXER in dB; a
  linked pair shows its shared fader, as the Anubis does), `_mute`,
  `_solo`, `_pan` (-100 left to 100 right), all on MIXER, and
  `_connected` (its input is connected)
- `strip_<id>_eq` and `_dynamics` (on), for each channel that has them
  (music and DAW inputs; a linked pair by its first strip), and
  `bus_<id>_eq` and `bus_<id>_dynamics`. Every other EQ and dynamics
  setting is a value feedback: see "Showing an EQ or dynamics setting".
- `strip_<id>_bus<bus id>_gain`, `_gain_text` and `_pan`: the same on each other bus
  the strip is shown on (e.g. `strip_1000_bus3_gain`, MIC 1 on CUE2).
  Pan can differ from bus to bus; on buses where the Anubis links pan
  to the mix, it's the value the web UI shows greyed out. Mute and solo
  on other buses are in the feedbacks.
- `bus_<id>_name`, `_gain` (master, dB), `_mute`,
  `_dim` and `_mono` on the buses that have those buttons,
  `_talk` on cue buses with a TALK button, and on monitor and cue buses
  `_soundid` (the SoundID profile's name, empty when off) and
  `_soundid_target` (its target mode: Flat, Custom or TranslationCheck)
- `talk_input` (the talkback source's strip name) and `talk_input_id`
  (its ID; 998 is the built-in talk mic)
- `cue_on_monitors`: the cue bus on the monitors by C > M, empty when none
- `bus_<id>_mon_to_cue`: M > C is on, for each cue bus with its own mix
- `preamp_<id>_mode`, `_gain` (dB), `_phase`, `_lowcut`, `_cut`, `_lock`,
  and where the preamp has them `_48v`, `_pad` and `_lift` (boost, which
  the Anubis stores as `lift`)
- `device_name`, `firmware`, `identify`

Meter readings aren't variables: see "Showing a meter reading".

**Levels are numbers** in dB, so they can be compared and calculated with:
`$(anubis:strip_1000_gain) > -10`. A fader at the bottom (-inf) is -144.5.
To show a level on a button, use the `_gain_text` variable beside it, which
reads as on the Anubis: `+6.0`, `-16.5`, `-inf`. Strips, buses and the
selected input have one.

#### Showing an EQ or dynamics setting

There are dozens for every channel and bus, so they aren't variables: a
button asks for the one it shows.

1. On the button, add a **local variable** of the feedback kind, and choose
   **Channel: value of an EQ or dynamics setting** (or **Bus: ...**).
2. Choose the strip or bus and the setting. Both can be expressions, so one
   button can follow a page's channel choice, or **Selected input**.
3. Show it as `$(local:<name>)`.

Levels, frequencies (Hz), times (ms), ratios and Q are numbers; on, in and
linked are true or false. A setting that isn't there is empty.

#### Showing a meter reading

Meters change ten times a second, so they aren't variables either:

1. On the button, add a **local variable** of the feedback kind, and choose
   **Meters: level as a value** or **Meters: gain reduction as a value**.
2. Choose the channel, and whether to show it now, its peak or (for a
   level) whether it clipped. Each side of a linked pair, a bus or a stereo
   connector is a channel of its own.
3. Show it as `$(local:<name>)`.

- **Levels** are dBFS to a tenth, or the text `-∞` for silence: test for
  that before comparing a level as a number. A strip's level is pre-fader.
- **Gain reduction** is dB to a tenth: 0 when nothing is reduced or the
  input is below about -70 dBFS. It covers each strip and bus with its
  dynamics on, and each strip with its de-esser on (with the de-esser
  licence). The Anubis sends no gain-reduction value itself: it is worked
  out from the stage's input and output levels (and the dynamics' makeup
  gain).
- Meters are snapshots every 100 ms, so short peaks can be missed.
- To follow a page's choice of channel, make the channel an expression that
  gives its id: `level_strip_<id>`, `level_bus_<id>_l` or `_r`,
  `level_io_<module>_<n>`, `gr_strip_<id>`, `gr_bus_<id>` or
  `deesser_strip_<id>`.

The meter presets come with this done.

#### Changing over from 0.5

- The meter variables are gone. Use the values above: the channel is the
  old variable's name without `_peak` or `_clip`, which are now a choice
  beside it. Buttons made from the meter presets keep their bar, but lose
  the figures in their text: place the preset again.
- `bus_<id>_dim` and `bus_<id>_mono` are only there for buses that have
  those buttons.

#### Changing over from 0.4

- `_gain` was text: for showing, use `_gain_text`. In an expression, the
  number works directly.
- `strip_<id>_<setting>` (such as `strip_1000_comp_threshold`) is now the
  channel value feedback with that strip and setting, and
  `bus_<id>_<setting>` the bus one. In an expression the setting's name is
  what followed the id: `comp_threshold`, `eq2_freq`. Only `_eq` and
  `_dynamics` are still variables.
- `preamp_<id>_gain` is a number too: `56`, not `56.0`.
- Buttons made from presets keep working, except for the level they show
  (`_gain`, above).

### Actions

Actions that set a value (a level, pan, gain, EQ or dynamics setting) have
**Learn**, which fills in what the Anubis has now. It changes only the
value, so a strip or bus given as an expression stays. A value given as an
expression that comes out beyond the field's range goes to the end of it.

- **Strip: mute** and **Strip: solo**: on, off or toggle, for a strip on
  a chosen bus, as the strip's own button does. A linked pair shown as
  one strip changes together. They work only where the Anubis's web UI
  shows that button and lets you press it: not on talk or cue return
  strips, not on a bus the strip isn't shown on or where its group is
  collapsed, and not while the strip's input is disconnected. When one
  is refused, the log says why. A strip change on MIXER or MIXER-ALT
  also changes the other, and any cue bus following the mix (the
  Anubis does this itself).
- **Strip: fader level**: sets a strip's fader on a bus to a level in dB,
  from -144.5 (-inf) to +6. Like the Anubis's own level entry, it keeps
  whole tenths of a dB and anything outside the range goes to the end.
- **Strip: fader up or down**: moves a strip's fader by a number of dB
  (negative moves it down), stopping at -inf and +6 dB. From -inf, +1 dB
  goes to -143.5 dB, the bottom of the scale.
- The fader actions work on music, DAW and effect return strips (the
  others have no fader on the Anubis), on any bus the strip is shown on.
  A linked pair moves together, as its shared fader does, keeping any
  difference between its two sides' own levels. Fast moves send only the
  latest level, at most every 50 ms, but every step counts.
- **Strip: pan** (to a position, -100 left to 100 right) and **Strip: pan
  left or right** (by a step, negative is left). As on the Anubis, pan
  can only be changed on MIXER, MIXER-ALT and a cue bus following the
  mix: on the other buses it is linked to the mix's pan, and
  the Anubis applies one pan change to all of them. A linked pair shown
  as one strip has no pan, and pan is off while the input is
  disconnected.
- **Bus: master level** and **Bus: master up or down**: a bus's master
  fader, in dB, like the strip fader actions.
- **Bus: mute**: on, off or toggle, on any bus. The MIXER bus mute is the
  main mute in the Anubis's web UI.
- **Bus: dim** and **Bus: mono**: on, off or toggle, on MIXER, MIXER-ALT
  and a cue bus following the mix, the buses the Anubis gives these
  buttons.
- **Bus: reference level**: puts a bus's master at the mixer's reference
  level (set in the Anubis's mixer settings), as double-clicking the master fader on the Anubis
  does.
- **Preamp: input type**: mic, line or instrument, where the preamp has
  that input (the combo inputs: mic and line; the jacks: line and
  instrument).
- **Preamp: gain** (a level in dB, rounded to 0.5 dB like the Anubis's
  gain entry) and **Preamp: gain up or down** (by a step): the gain for
  the preamp's current input type, kept in the range the preamp
  reports.
- **Preamp: 48 V**: phantom power on or off, only on preamps that have
  it and only while set to Mic. Check what's plugged in before using it.
- **Preamp: pad / boost**: boost, off or pad, on mic preamps that have it,
  while set to Mic.
- **Preamp: phase invert**, **Preamp: cut** and **Preamp: low cut**: on,
  off or toggle. Low cut uses the frequency the preamp offers.
- **Preamp: lock**: as the preamp's lock button. While a preamp is
  locked, every other preamp action on it is refused; unlock it first.
  A preamp the Anubis reports as off line can't be changed at all.
- **Talkback: talk to a cue bus**: on, off or toggle, as the bus's TALK
  button. Only cue buses with their own mix have one (not a cue bus
  following the mix). For a button that talks while held, use On when
  pressed and Off when released, as the presets do; On and Off are
  always sent, so a quick tap can't leave talkback on.
- **Bus: SoundID**: SoundID Reference on a monitor or cue bus, as
  SOUNDID REFERENCE in the bus's menu: on with a chosen profile, off, or
  toggle (off when the bus already uses that profile, otherwise on with
  it). The profiles are the ones loaded on the Anubis (upload them in
  its web UI). SoundID takes 10 of the mixer's EQs: turning it on where
  it's off is refused when fewer are free, as on the Anubis. Not on the
  Neumann edition.
- **Talkback: TALK key for a cue bus (tap or hold)** and **Talkback:
  TALK ALL key (tap or hold)**: put one on the key's press with Key set to
  Pressed and one on its release with Key set to Released, as the presets
  do. A tap turns talkback on and leaves it on; a tap while it's on turns
  it off. Held for at least the set time (500 ms by default), it talks
  only until the key is let go.
- **Talkback: talk to all cue buses**: TALK ALL, to every cue bus with
  its own mix. Toggle turns them all off if talkback to any cue bus is
  on, otherwise all on, as on the Anubis.
- **Talkback: source**: the input the talkback uses, as TALK INPUT in a
  strip's menu: a music input or talk mic strip shown on MIXER or
  MIXER-ALT. TALK is the built-in talk mic.
- **Cue bus: C > M (listen on the monitors)**: on, off or toggle, as the
  cue bus's C > M button: puts that cue bus on the monitors (MIXER and
  MIXER-ALT) in place of the mix. One cue bus at a time: turning one on
  replaces any other, and Off only takes off the chosen bus. Only cue
  buses with their own mix, and refused while cue monitoring is turned
  off in the Anubis's settings. It doesn't change talkback: talking to a
  cue bus carries on when that bus or another goes on the monitors.
- **Cue bus: M > C (send the monitor mix to it)**: on, off or toggle, as
  the M > C button on the cue bus's return strip: the cue bus gets the
  monitor mix. Turning it on for a cue bus that C > M has put on the
  monitors takes it off them (the Anubis does this itself). Only cue
  buses with their own mix, and refused while cue monitoring is turned
  off in the Anubis's settings.
- **Cue bus: M > C ALL**: M > C on every cue bus with its own mix. Toggle
  turns them all off if any has M > C on (the Anubis's M > C CLEAR),
  otherwise all on.
- **Channel: recall a snap**: pick a stored snap (EQ, dynamics, or
  de-esser when the Anubis has the de-esser licence; factory snaps are
  marked) and a channel (a music or DAW input; a linked pair is one
  entry and gets the snap on both sides). Recalls it as choosing it in
  the channel's snap list does. A snap also switches that section on or
  off as it was stored. There is no feedback for which snap is loaded:
  the Anubis doesn't keep track of that.
- **A channel's EQ and dynamics**, named by section as in the web UI.
  Each acts on a music or DAW input (a linked pair by its first strip;
  the Anubis applies it to both sides) and keeps to the web UI's ranges
  and resolution. The "set" and "up or down" actions are separate; an up
  or down step is negative for down.
  - **EQ: on/off**, **EQ: link (linked pair)**, **EQ: band in/out**,
    **EQ: band type** (low cut, low shelf, peak, high shelf, high cut),
    **EQ: band frequency, gain or Q** and **... up or down**: frequency
    20–20000 Hz, gain ±24 dB to 0.1 (under ±0.1
    is 0), Q 1–100.
  - **Dynamics (Global)**: **on/off**, **link (linked pair)**, **makeup
    gain** and **... up or down** (±36 dB), **auto makeup on/off** (the
    Anubis then sets the makeup itself), **key (sidechain) input** (any
    other input whose dynamics are on, or none). Makeup and auto makeup
    only while the dynamics are on, as in the web UI.
  - **Dynamics (Gate)**, **(Compressor)**, **(Limiter)**:
    **in/out** (the band's bypass; it only acts while the dynamics are
    on), and **threshold, ratio, attack or release** and **... up or
    down**. Thresholds: gate and limiter -144 to 0 dB, compressor -96 to
    0 dB. Ratio (n of n:1): compressor 1 to 32, one decimal; the gate's
    (1:32) and limiter's (32:1) are fixed. Attack 0.1–200 ms; release up
    to 2 s, from 12 ms (gate), 11 ms (compressor) or 50 ms (limiter).
    Attack and release up or down move in knob steps. The web UI has no
    expander control, so neither has the module: the expander's state
    still shows in the feedbacks (as a colour, or as a value).
  - **Knob steps:** frequency, Q, ratio, attack and release are
    logarithmic knobs in the web UI. Their "up or down" actions move
    along that same scale: 100 steps cover the knob's whole travel, so
    one step is a small, even-feeling move anywhere in the range (always
    at least one unit: 1 Hz, 0.1 of ratio, 1 µs). Thresholds and gains
    step in dB.
  - **Only what the web UI lets you change at the time**: an EQ band's
    controls only while the EQ is on; no gain on a low or high cut, a Q
    only on a peak band; the dynamics' makeup, key input and band in/out
    only while the dynamics are on; ratio, attack and release only while
    that band is in too (its threshold can be set while it's out). The
    module refuses the rest, as the web UI greys them out.
  - Turning EQ or dynamics on is refused when the Anubis reports none of
    that kind left for it. Buttons made with 0.3.0's "Channel: …"
    processing actions are moved to these when the module updates.
- **A bus's EQ** (every bus has one; buses have no EQ link):
  - **Bus EQ: on/off** (needs two free EQs on the mixer: a bus is
    stereo), **Bus EQ: band in/out**, **Bus EQ: band type**, **Bus EQ:
    band frequency, gain or Q** and **... up or down**, for bands 1–12,
    as many as the bus has; ranges, steps and rules as for a channel.
  - **Bus EQ: add or remove bands**: MIXER, MIXER-ALT and the cue buses
    can have 4, 8 or 12 bands, as the EQ's bands menu (ADD BANDS 5–8,
    9–12; REMOVE BANDS). Added bands are flat peaks (Q 10) spread across
    the range as the web UI places them; removing takes the last four.
    Only while that bus's EQ is on. Each four bands take two of the
    mixer's EQs (a 12-band bus EQ takes six): adding is refused with fewer
    than two free, and turning a bus EQ on with fewer than it needs.
- **A bus's dynamics** (every bus but REVERB, as the web UI; buses have
  no link or key input). The DYNAMICS bus (parallel processing) is always
  on, as in the web UI: its settings can be changed, not its on/off (mute
  its return strip instead). Some of its stored settings sit outside the
  knobs' ranges (an attack of 0.00 ms): a step up brings them into range,
  a step down does nothing.
  - **Bus Dynamics (Global)**: **on/off**, **makeup gain** and **... up
    or down**, **auto makeup on/off**.
  - **Bus Dynamics (Gate)**, **(Compressor)**, **(Limiter)**: **in/out**,
    **threshold, ratio, attack or release** and **... up or down**, with
    the same ranges, knob steps and rules as a channel's.
  - Turning a bus's dynamics on takes two of the mixer's dynamics and one
    of its post-FX master gains (five in all, so five buses at most):
    refused, as in the web UI, when either has run out.
- **Anubis: identify**: on, off or toggle, as the web UI's Identify me
  switch: the Anubis shows itself.
- **Meters: reset peaks**: starts every peak hold and clip indicator of
  this connection again. Nothing is sent to the Anubis.
- **Selected input: step**: next, previous, first or last of the
  connected inputs, in the Anubis's on-screen order (a linked pair once),
  wrapping round. Nothing is sent to the Anubis: it only chooses the
  input that the strip mute, solo, fader and pan actions act on when
  their strip is set to **Selected input**. From an input that has been
  disconnected, next goes to the first and previous to the last. The
  choice is kept by the module, and starts again at the first connected
  input when Companion or the connection restarts.
- **Read the Anubis state again**: reads everything again. Sends nothing
  to the mixer.

### Presets

Ready-made buttons, listed once the Anubis has been read, from its own
strips, buses and preamps:

Most are listed once for each strip, bus or preamp. Which one a button is
for is its **local variable** (`strip`, `bus` or `preamp`): change that
after placing it and the text, action and colours all follow. There are
also **dials**, for a surface that has them: turn for the level or gain,
1 dB a step, and push to mute.

- **Strips (MIXER)**: mute and solo (where the strip has them; grey
  while its input is disconnected) and fader up / down 1 dB showing the
  level, for each strip.
- **Selected input (step through)**: ▲ and ▼ (previous and next
  connected input), a key showing the selected input's name and level
  on MIXER, and its mute, solo and fader up / down 1 dB on MIXER (grey
  while its input is disconnected). The keys follow strips that are
  moved, renamed, linked or connected on the Anubis. Change the bus in
  the keys' actions and feedbacks to use them on a cue mix.
- **Buses**: mute for each bus; dim and mono for MIXER, MIXER-ALT and a
  cue bus following the mix.
- **Preamps**: 48 V, phase, low cut, cut and lock (where the preamp has
  them) and gain up / down 1 dB showing the gain.
- **SoundID**: each profile on each monitor and cue bus, as a toggle
  lit while the bus uses that profile.
- **Talkback**: TALK for each cue bus with a TALK button and TALK ALL
  (tap to latch, hold to talk while held); C > M for each cue bus with
  its own mix (lit while that bus is on the monitors); M > C for each of
  them and M > C ALL (lit while M > C is on); and a source button for
  each strip that can be the talkback's input.
- **Anubis**: identify.
- **Meters: strips / buses / analogue I/O** (with the meters on): a
  level button for each, with the name and peak, and a narrow bar up the
  right side; pressing one resets the peaks. Also **Reset meter peaks**.
- **Gain reduction** (with the meters on): for each strip and bus with
  dynamics on, and each strip with its de-esser on ("DS"): the name, the
  value and the peak, with a narrow red bar up the right side.

Each lights up with the state, whatever changed it.

### Linking and unlinking strips

Buttons keep addressing a strip by its ID, so changing links on the
Anubis changes what some buttons do:

- **Unlinking a pair**: a button set up for the pair (e.g. "Stream-L +
  Stream-R") now controls only the left strip, as the Anubis's own strip
  buttons do. Set up a second button for the right strip if needed.
- **Linking two strips**: buttons for the first (left) strip now control
  the pair. Buttons for the second strip are refused, with a line in
  the log, until they're pointed at the pair; their feedback still
  shows that strip's own state.
- **Expanding a pair** (still linked, shown as two strips): each side is
  controlled on its own, as on the Anubis.
- A linked pair shown as one strip has no pan, as on the Anubis.

### Notes

- Strips and buses are picked from the Anubis's own list and remembered
  by their ID, not their position, so moving or renaming strips on the
  Anubis doesn't change what a button shows.
- The module only sends what the Anubis's own web UI sends. It can't
  reboot, save, reset or delete anything, and can't store or delete
  snaps, only recall them.

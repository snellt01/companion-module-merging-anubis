# companion-module-merging-anubis

Bitfocus Companion module for the Merging Anubis (Music mission), writing
through the web UI's CometD API. Started from
`bitfocus/companion-module-template-ts`. Docs and to-dos: `README.md`
(checkboxes); user help: `companion/HELP.md`.

**Keep site-specific details out of tracked files**: addresses,
hostnames, a unit's strip names, test logs, how and where Companion is
installed, local paths. They go in `CLAUDE.local.md` (gitignored), which
also says where the decoded API notes and test records are kept. Test
data uses neutral names.

## The rule that comes first

Nothing the module does may corrupt the Anubis or make it work in a way
it isn't designed to. In practice:

- Write only with messages the Anubis's web UI sends, built exactly as it
  builds them, from a fixed list in the code. No generic path or value
  setter, ever, not even behind an option.
- Never send `/service/ravenna/commands` (`update`, `save`, `restart`,
  `reboot`, `shutdown`, `reset_to_factory`), anything under
  `/commands/`, `$.actions.*` other than any the user approves (approved:
  `recall_from_subset` onto a channel, 2026-12-12),
  `delete_*` / `clear_*`, or network, PTP, NMOS, session or identity
  settings (except `identify`).
- Send nothing on connect. Subscribe, then read the state with
  `GET /API/get_device_status:<JSONPath>`. One exception (user,
  2026-12-21; Companion's docs put no limit on it): `talking_to_cue:
false` for a bus this module turned on and couldn't turn off while the
  connection was down (`TalkOffs` in `src/talkback.ts`). Forget it as soon
  as the state shows talkback off: it must never stop someone else's.
- Write only in the Music mission (user, 2026-12-21): `AnubisConnection`
  refuses every write in any other.
- Before a write, check the strip, bus or preamp exists in the current
  state and the value is in range (strip and bus levels −1445…60 tenths
  of a dB; preamp ranges and available controls from the module's
  `custom.ins.capabilities.channel`, including `*_ro`; honour `lock`).
  After it, check what comes back on `/ravenna/settings`.
- At most one publish per control every 50 ms (latest value wins), like
  the web UI. All writes go through `src/outbox.ts`; build them from
  `anubis.target` (the state plus what's on its way), never `model`, or
  fast dial steps are lost. A write the Anubis reports somewhere else than
  its own path needs `shows`.
- Address strips and buses by tree id, never on-screen position.

## Decisions

- **48 V phantom power is included**, with no opt-in setting; only on
  preamps whose capabilities list 48 V, and not while `lock` is on.
- **No read-only mode on untested firmware**: log a warning instead.
  Tested firmware: `2.1.1-RL-26Q4-20261119.2+66bd8ca2` and
  `2.0.0-RL-26Q2-20260605.2+9abce1f5` (`TESTED_FIRMWARE`; add a version
  only once its writes have been tested, and update the README with it).
- **Disconnected: buttons keep their last state** (user, 2026-12-21), with
  a small error icon in the corner. Companion draws that itself from the
  connection's status (`showStatusIcons`), so the module only has to keep
  the status right: `ConnectionFailure` stays up while it retries. Don't
  add an icon of our own. Meters still go blank.
- **Faders go to +6 dB** (60), the Anubis's own maximum.
- **Meters: all of them, opt-in** (user, 2026-12-13; gain reduction only
  from 2026-12-12, no metering before). "Mixer meters", **off by
  default**, subscribes to `/ravenna/monitoring_meters`: levels and clips
  (`ov_clips` bit 2, as the web UI) of shown strips and buses, gain
  reduction of dynamics and de-essers in use. "Analogue I/O meters", also
  off, adds `/ravenna/meter` for the analogue inputs and outputs (router
  module types 151 / 150, not `io_hidden`). Real values to 0.1 dB. Peak
  hold: the connection's (0–60 s), or each feedback's own;
  the module keeps a minute of readings per meter for that. Peak reset is
  the module's own; never send the Anubis's `meter_reset_all_holds`.
  Each subscription costs the Anubis CPU (every meter to every client, 10
  a second), hence opt-in, and **asked for only while a feedback reads
  them** (user, 2026-12-28, 0.6.0; `src/meter-use.ts`): `/meta/subscribe`
  and `/meta/unsubscribe` while connected, 5 s after the last one goes. A
  feedback on any page counts. De-esser GR only with `deesser_authorized`,
  like the web UI and the snap list. Meters go blank (values
  null, no bar) when pushes stop for 2 s or the connection fails:
  never a frozen level that looks live. Kept as built (user,
  2026-12-13): bar ranges 60 dB (levels) and 20 dB (GR), a clip shows for
  the peak hold (no latch), values update at the Anubis's 10 a second. Silence shows as `-∞`
  in level values (a string; GR stays a number).
- **Meter display: bars the module draws** (advanced feedbacks
  `gr_meter`, `level_meter`; user, 2026-12-13, over Companion's gauge,
  which was removed). Gain reduction is solid red. The presets put a
  narrow bar (8% of the button) up the right side, leaving the text the
  rest: a simple button's text spans its whole width. On a layered
  button (Companion 5 makes every button layered, presets included) the
  bar shows only in an image element the feedback's style override points
  at (`base64Image` = `imageBuffers`); a preset gets one automatically.
  `level_meter` draws the strip's or bus's GR stages beside its levels
  (`withGr`, default on; user, 2026-12-13), in the same image, one
  channel's width each. Post-fader (`pickoff: 'post'`, strips only; user,
  2026-12-13) is computed exactly as the web UI does (`UpdateMeters`):
  level + `sends[bus].gain / 10`, off at or below −72 dB, nothing else;
  bars only, no values.
  **Kept as advanced feedbacks although Bitfocus discourages them** (user,
  2026-12-21: "important to the design"): the README's "Meter bars"
  section says how they work and why; keep it current.
- **Levels are numbers; EQ and dynamics settings are value feedbacks**
  (user, 2026-12-21, 0.5.0). `_gain` in dB, -144.5 for -inf, and
  `_gain_text` for showing. Only `_eq` and `_dynamics` (on) are variables;
  the rest is `channel_value` / `bus_value` (`src/processing.ts`), whose
  setting names are the old variables' endings. Don't add a variable per
  setting per strip or bus: a value feedback instead. **Meter readings are
  value feedbacks too** (`level_value`, `gr_value`; user, 2026-12-28,
  0.6.0). Levels and pans on other buses stay variables (same date): they
  change rarely, and other mixer modules do the same.
- **Presets are templates** (0.5.0): one preset for each kind of key, with a
  local variable `strip`, `bus` or `preamp`.
- **Set and step actions stay separate, with their names** (user,
  2026-12-13): `strip_fader` / `strip_fader_step` ("Strip: fader up or
  down"), `bus_master` / `bus_master_step`, `preamp_gain` /
  `preamp_gain_step`, and pan likewise. A rename and a merge were both
  considered and turned down.
- **Channel processing writes** (user asked for them, 2026-12-13, for a
  channel page on the Stream Deck +): a channel input's EQ and dynamics
  `{enabled}`, and only the compressor and limiter bands
  (`dynamics_bands[2]` / `[3]`: `{bypass}`, `{threshold}` in the web UI's
  ranges). Music and DAW input channels only, a linked pair by its first
  strip (the Anubis mirrors these to the partner). Turning a section on
  is refused when `dsp_ressources` shows too few left (one per side).
  Extended (user, 2026-12-14, "map all of the parameters"): every EQ and
  dynamics field the web UI writes (EQ link and bands; dynamics link,
  makeup, auto makeup, key input; gate, compressor, limiter threshold,
  ratio, attack, release; the expander was in at first, see below), in its ranges and resolution, the
  actions named by section ("EQ: …", "Dynamics (Gate): …", "Dynamics
  (Global): …"). Links, and the key input of a linked pair, go to both
  sides as the web UI sends them. Not a send's `solo_safe` (no web UI
  write). De-esser controls are on the roadmap: only with
  `deesser_authorized`. Bus EQ too (user, 2026-12-14, "add up to 12
  bands"): on/off, bands 1–12, and ADD / REMOVE BANDS on buses 0–6 (the
  web UI's range), the one write that sends a whole list (`{eq_bands}`,
  kept bands copied from the state unchanged, checked field by field).
  Writes keep to the web UI's enabled state, not just its ranges: no
  band edits while the section is off, no gain on a cut, Q only on a
  peak, ratio/attack/release only while the band is in. Adding bands
  needs 2 free mixer EQs, and a bus EQ turns on only with 2 per 4 bands
  free (measured: each 4 bands take 2; stricter than the web UI).
  Bus dynamics too (user, 2026-12-14, "add bus compression"): on the
  buses the web UI has BUS DYNAMICS for (bus type ≠ 3: not REVERB): on/off,
  makeup, auto makeup, and the bands; no link or key input on a bus.
  The DYNAMICS bus (8) included too (user: "Yes include it"), as the web
  UI: its settings, never its on/off (always on). Its stored attack,
  release and ratios sit outside the knobs' ranges; a step never moves
  against its direction, so a step down there sends nothing.
  Turning dynamics on (bus or channel) needs a free post-FX master gain,
  and a bus needs 2 free dynamics, as the web UI checks. **No expander
  writes**: the web UI (firmware 2.1.1) has buttons only for GATE, COMP
  and LIM, so the 0.4.0 expander actions were taken out (the unit had
  accepted them in the test; its state still shows).
- **Steps follow the web UI's own scales** (user, 2026-12-14: "a
  percentage does not make sense ... check how the Anubis web ui handles
  them"): a setting the web UI turns on a log knob (EQ frequency and Q,
  ratio, attack, release) steps along that knob's curve, 100 steps per
  travel (`KNOB_CURVES`, `knobStep` in `src/writes.ts`), rounded as the
  knob rounds; linear ones (thresholds, gains) in dB. For any new
  control, read how the web UI scales and rounds it before choosing a
  step.
- **Feedbacks show only what the Anubis's state holds** (user,
  2026-12-12): no feedback built from the module's own memory of what it
  sent. So snap recall has no "snap loaded" feedback: the unit keeps no
  record of which snap a channel last had.

## The Anubis's API

Decoded from the Anubis's web UI and from what a unit sends back; the
notes are kept outside this repo (see `CLAUDE.local.md`). **Never copy
Merging's UI code, or close paraphrases of it, into this repo**: write
from the decoded description. Key behaviour: a strip change on MIXER or
MIXER-ALT also changes the other and any cue bus following the mix;
`link_gain` moves both sides of a pair, keeping their offset; one pan
change applies to every bus (though stored values can differ per bus);
a collapsed linked pair is written once to its left strip with
`link_*`; OSC changes come back with `osc: true`. The Anubis sends
partial lists kept by id (e.g. a few strips, one send each): merge them
by id, never by position, and read the state again when one adds or
leaves out items. Publish one message at a time beside the long poll, as
CometD's own client does: several at once made a unit close a
connection.

## Code and tests

Layout is in the README ("How it works"). `yarn test` runs vitest against
the pretend Anubis (`src/__tests__/fake-anubis.ts`), which serves
`fixtures/anubis-state.json` (trimmed and anonymised from a real unit;
keep serial numbers and local names out). Its `forbidden` list records
any message that isn't `/meta/*`; the connection tests require it to
stay empty. When writes are added, give the fake an allowlist of
expected publishes and keep that check for everything else. Develop
against the pretend Anubis, not a real one.

## Testing on a real unit

Only when the user asks, one control at a time, on a strip or bus not in
use, each change undone straight away; save a restore point first (a
state dump plus the device configuration file, `GET
/commands/get_device_configuration`, what the web UI's DOWNLOAD SNAPSHOT
opens: a one-off backup, never from the module). The unit, and where
restore points and results go, are in `CLAUDE.local.md`.

## Build and run

Node 26 (`engines`) and Yarn 4 via corepack: `corepack yarn install`,
`build`, `lint`, `test`, `package`. `.yarnrc.yml` blocks dependency
install scripts and packages newer than 3 days. The pre-commit hook
(husky, lint-staged) calls `yarn` by name; where it isn't on the PATH,
put a corepack shim there (`corepack enable --install-directory <dir>
yarn`). Module API `@companion-module/base` 2.2 (Companion 5.1 or later), runtime `node26`.

CI: Node CI (build, lint, tests) and Bitfocus's module check run on
every push. The repo is public: nothing site-specific in any commit.

**Versions** (user, 2026-12-13): semantic versioning, 0.x until it's
submitted to Bitfocus. Set the version only in `package.json`
(packaging copies it into the manifest; the manifest's `0.0.0` is a
placeholder). A commit that adds features bumps the minor, one that only
fixes bumps the patch, in that same commit, and that commit is tagged
`vX.Y.Z` (annotated) and the tag pushed with it. Docs-only commits don't
bump. The first: `0.2.0` (metering and snap recall).

Release (only if the user decides to): Bitfocus creates
`bitfocus/companion-module-merging-anubis` on request, tag `vX.Y.Z`,
submit the version at developer.bitfocus.io for review.

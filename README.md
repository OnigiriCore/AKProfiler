# AK Profiler

[![Public regression](https://github.com/OnigiriCore/AKProfiler/actions/workflows/regression.yml/badge.svg?branch=main)](https://github.com/OnigiriCore/AKProfiler/actions/workflows/regression.yml)

**From raw dsPIC33AK logs to cycle budgets, IRQ timelines and regression checks.**

[Quick start](#first-run) · [Compare builds](#regression-and-external-estimates) · [Frame format](#input-contract)

| Window | Median cycles | p95 | Maximum | Median at 200 MHz |
|---|---:|---:|---:|---:|
| 1 | 320 | 324 | 324 | 1.60 µs |
| 2 | 528 | 532 | 532 | 2.64 µs |

Synthetic output from `node ak.js demo`. Open [index.html](index.html) locally to explore the same data with the GUI.

Offline dsPIC33AK performance analysis. One parser powers the command
line and the included local GUI. No packages, account or network required.
Use Node.js 22+ or a recent browser. All examples are synthetic.

## First run

In a POSIX shell or cmd.exe:

```sh
node --test test.js
node ak.js demo > run.log
node ak.js analyze run.log
node ak.js compare run.log run.log 5
```

Use a single dash in place of a log to read standard input. In Windows
PowerShell 5 use `node ak.js demo | Set-Content -Encoding ascii run.log`.
For Windows USB CDC acquisition run
`./capture.ps1 -Port COM4 -OutputPath run01.log -Seconds 30` with a new
filename and the actual port. It asserts DTR, which may reset some devices.
It retains bytes even if parsing fails. Capture complete frames only.

Open **index.html** directly and choose **Synthetic example** or **Open log**.
The table shows per-window medians, p95, worst cycles, CPI and event totals.
Inspect signed waveforms, trigger location and nested IRQ durations. Select
a baseline log or prediction JSON to compare. Web Serial at 115200 is
optional and needs a supported secure context and user-selected port.
Stop after a complete frame and use **Save log** to retain the raw text.
Selecting a new file or serial port clears the previous export. Save your
log first. A disconnect preserves any text already received for inspection.
Only connect a device you intend to open. This tool sends no commands.

## Regression and external estimates

`node ak.js compare CURRENT BASELINE [percent]` compares median net cycles
by window ID. `node ak.js predict CURRENT expected.json [percent]` accepts
an independent estimate in the same units. Example for the demo:

```json
{
  "source": {"key":"00000001000000020000000300000004","hz":200000000,"sim":1},
  "windows":[{"id":1,"median":320},{"id":2,"median":528}]
}
```

Matching source metadata and identical window sets are required. Choose
a source key that identifies board and workload consistently across builds.
Results include signed cycles and percent. A slowdown strictly greater
than the limit (default 5%) exits 1. Success exits 0 and invalid input
exits 2. CPI uses sums of corrected counts, and is null for nonpositive
net instructions. Quantiles use nearest rank. Totals may include negative
noise and overlapping stalls. Treat few-sample comparisons as exploratory.

## Input contract

ASCII text up to 8 MiB. Each nonblank line contains AKP1 or AKT1, a colon,
the payload in hex and an asterisk followed by eight CRC hex digits.
The CRC is CRC-32/ISO-HDLC over decoded payload bytes. Words are 32 bits,
big endian. Use `AK.encode(kind, words)` from core.js as a reference writer.
Each payload starts with four opaque key words, clock Hz, simulation flag
(0 target or 1 simulation) and record count N (1..16384).

- AKP1 adds selector words 0x060d0201 and 0x0c040a07, followed by N rows
  of window ID and eight raw event counts. First row is ID 0, the empty
  window subtracted from each subsequent row. Repeat IDs for statistics.
  In order the events are cycles, instructions, fetch stalls, branch misses,
  address hazards, read stalls, write stalls and interrupt latency cycles.
  With PeripheralCore use MCU_HAL_AK_PMU_DEFAULT. Check each 64-bit
  counter fits an unsigned 32-bit word before export. Never truncate.
- AKT1 adds dropped count (must be zero) and a trigger-present flag (0/1),
  then N rows of tick, kind, ID and value. Kind 1 enters an IRQ, 2 leaves,
  3 samples a signed two's-complement channel and 4 marks the trigger.
  Ticks use the declared Hz. Adjacent gaps must be less than 2^31 ticks.
  IRQ intervals include nested interrupts. Each trace must be self-contained.

Only these layouts are accepted. Validate producer compatibility before
using recorded data. Tests cover synthetic frames, CRC, rollover, IRQ
nesting, comparison gates, CLI processes and a GUI DOM test double. CI also exercises the GUI in headless Chrome.
Board compatibility, physical timing and serial I/O require separate checks.
Keep captures, user predictions, hardware IDs and generated reports out of Git.

## License

Apache-2.0. This is an independent tool with no bundled firmware or SDK.

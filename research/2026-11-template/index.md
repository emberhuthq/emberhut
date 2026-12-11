---
title: "A template for research pieces: how long does a tool call take?"
date: 2026-11-28
authors:
  - name: OpenSecond maintainers
    url: https://github.com/opensecond/opensecond
abstract: >-
  This piece is a template. It shows every part a research write-up on this site can use: an abstract, a method and
  data box, math, a diagram, a figure made by a script in the repository, footnotes and a reference list from a BibTeX
  file. Its example question, how long an agent's tool calls take by kind, is answered with synthetic numbers, so
  nothing here is a finding. Copy its folder to start a new piece.
bibliography: references.bib
template: true
method:
  summary: >-
    A small Rust program in `analysis/` draws 60 synthetic timings for each of three kinds of tool call from a fixed
    seed, takes each kind's median with a 95% bootstrap interval, and writes the CSV and the figure, for light and
    dark paper. Run `cargo run --release --manifest-path analysis/Cargo.toml` in this piece's folder to get the same
    numbers again.
  code: ./analysis/src/main.rs
  data: ./data/tool-calls.csv
tags: [template, method]
---

An assistant that works with tools spends much of each answer waiting: on a file read, a shell command, a page
fetch. Agent designs since ReAct interleave a model's reasoning with such actions [@yao2023react], and models can be
taught when to call a tool at all [@schick2023toolformer]. Benchmarks of coding agents judge the end result
[@jimenez2024swebench], but rarely the time each step costs. This template asks that smaller question, with made-up
data, to show how a piece is laid out.

## The question

When the assistant answers, how much of the wait is the tools, and which tools? We split an answer's time into the
model's own time and the time of each tool call $i$ it makes:

$$
T_\text{answer} = T_\text{model} + \sum_{i=1}^{k} t_i
$$

Tool calls reach the hut through one interface whatever the tool is, as with servers speaking the Model Context
Protocol [@mcp2025spec], so each $t_i$ can be measured at the same place.[^where]

## How a call is timed

The hut starts a timer when the model asks for a tool and stops it when the result goes back to the model. The time
in between is $t_i$, whatever the tool did.

```mermaid
sequenceDiagram
    participant M as Model
    participant H as Hut
    participant T as Tool
    M->>H: call a tool
    Note right of H: timer starts
    H->>T: run it
    T-->>H: result
    Note right of H: timer stops
    H-->>M: result
```

## What the numbers say

Durations of tool calls are skewed: most are quick and a few are slow. So the figure shows each call as a dot on a log
scale and summarises each kind by its median $\tilde{t}$, not its mean. The interval around each median comes from
the bootstrap [@efron1979bootstrap]: resample the $n$ calls with replacement $B$ times, take the median of each
resample, and keep the middle 95% of those medians.

$$
\left[\, \tilde{t}^{*}_{(0.025B)},\ \tilde{t}^{*}_{(0.975B)} \,\right], \qquad B = 2000
$$

![Each dot is one call; the large mark is the median with its 95% interval. The data is synthetic.](./figure-tool-calls.svg "Median duration of three kinds of tool call, 60 calls each, with 95% bootstrap intervals.")

| Kind of call | Median | 95% interval |
| --- | ---: | ---: |
| Read a file | 37 ms | 32–40 ms |
| Run a command | 382 ms | 329–455 ms |
| Fetch a page | 1002 ms | 825–1162 ms |

In this made-up data, fetching a page takes more than twenty times as long as reading a file. A real piece would go on
to ask whether that matters next to $T_\text{model}$.[^real]

## What a real piece adds

A real piece says where its data came from and what was left out. Numbers from people's own use of OpenSecond are
published only in aggregate, never one person's data; [About this research](../about.md) explains how.

[^where]: A real study would say which version of the hut it measured, and on what kind of machine.

[^real]: And it would report the model's time beside the tools', from the same answers.

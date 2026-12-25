# Find the duck

There’s a duck under one of these cups. Lift them one at a time, or hire the quantum machine: it peeks under all of them at once, but won’t tell you what it saw.

![Sixteen cups with flags. Each peek makes one flag taller and the rest shorter, until the machine lifts the right cup](docs/images/cups.webp)

**Try it:** download [`cups/index.html`](cups/index.html) and open it. It’s one file and works offline.

With 4 cups, the machine peeks once and never misses. With 64, six peeks give it better than 99%. Let it peek too many times and it gets worse again, which is the strangest part. Every step is shown as flags on the cups, so you can watch how it cheats.

You can also save the 4 and 8 cup games as a list of quantum gates that a real quantum computer can read.

## The race

The other half is about speed. It runs a bigger quantum program three ways on your own computer, and times them.

![The race page, with every possible answer as a dot and the lap times of all three ways](docs/images/race.webp)

- **The copier** makes a fresh copy of everything at every step.
- **The scribbler** changes the numbers where they are.
- **The planner** joins steps together first, so there’s less to do.

It’s written in C++. All three have to give the same answers before the clock starts, and every result is saved and can’t be changed later. You can also build your own quantum program, step by step, at `/legacy/`.

```sh
python scripts/build_native.py --cxx g++
python -m loom.server --port 8913
```

Open http://127.0.0.1:8913 and press **New race**. You need Python 3.11 or newer and a C++17 compiler. On Windows, `python scripts/fetch_windows_toolchain.py` downloads one and checks its fingerprint.

<details>
<summary><b>Good to know</b></summary>

- The cup game is Grover’s search, from 1996.
- This is a normal computer pretending to be a quantum one. To do that it keeps track of every cup, so it isn’t actually faster at finding ducks.
- Real quantum computers make mistakes, so they’d win less often than this.
- Race times depend on your computer and whatever else it’s doing. They say which way of pretending is faster, and nothing about real quantum machines.
- More about the build-your-own page: [how it works](docs/circuit-laboratory.md).

</details>

## Checking it

```sh
node --test
python -m unittest discover -s tests
node scripts/verify_native.mjs
python scripts/qualify_runtime.py
```

The cup game is worked out three times: with the flags you see, as real gates in JavaScript, and as the same gates in C++. All three agree. The C++ program is also compared with separate JavaScript code on 339 programs and 85,140 answers. The last command stops races halfway, on purpose, and checks that nothing half-finished gets saved.

Code: [MIT](LICENSE). Fonts: Bungee, Bungee Inline and Cabin, under the SIL Open Font License.

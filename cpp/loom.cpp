#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <complex>
#include <iomanip>
#include <iostream>
#include <limits>
#include <stdexcept>
#include <string>
#include <vector>

using C = std::complex<double>;
using Matrix = std::array<C, 4>;
using State = std::vector<C>;
struct Gate {
  std::string kind;
  int target, control, first, last;
  double angle;
  Matrix matrix;
  bool single() const { return kind != "CX" && kind != "CZ" && kind != "SWAP"; }
};
constexpr double pi = 3.14159265358979323846;
using Clock = std::chrono::steady_clock;
volatile double consumed = 0;

Matrix matrix(const std::string &k, double a) {
  const double h = std::sqrt(0.5), c = std::cos(a / 2), s = std::sin(a / 2);
  if (k == "H")
    return {h, h, h, -h};
  if (k == "X")
    return {0., 1., 1., 0.};
  if (k == "Y")
    return {0., C(0, -1), C(0, 1), 0.};
  if (k == "Z")
    return {1., 0., 0., -1.};
  if (k == "S")
    return {1., 0., 0., C(0, 1)};
  if (k == "T")
    return {1., 0., 0., C(h, h)};
  if (k == "RX")
    return {c, C(0, -s), C(0, -s), c};
  if (k == "RY")
    return {c, -s, s, c};
  if (k == "RZ")
    return {C(c, -s), 0., 0., C(c, s)};
  if (k == "CX" || k == "CZ" || k == "SWAP")
    return {};
  throw std::runtime_error("Unsupported gate");
}

Matrix multiply(const Matrix &b, const Matrix &a) {
  return {b[0] * a[0] + b[1] * a[2], b[0] * a[1] + b[1] * a[3],
          b[2] * a[0] + b[3] * a[2], b[2] * a[1] + b[3] * a[3]};
}

std::vector<Gate> fuse(const std::vector<Gate> &gates) {
  std::vector<Gate> result;
  for (const auto &gate : gates) {
    if (!result.empty() && gate.single() && result.back().single() &&
        gate.target == result.back().target) {
      auto &previous = result.back();
      previous.matrix = multiply(gate.matrix, previous.matrix);
      previous.last = gate.last;
      previous.kind = "FUSED";
    } else
      result.push_back(gate);
  }
  return result;
}

void inplace(State &state, const Gate &gate) {
  const size_t size = state.size(), bit = size_t(1) << gate.target;
  if (gate.single()) {
    for (size_t base = 0; base < size; base += bit * 2) {
      for (size_t offset = 0; offset < bit; ++offset) {
        const size_t i = base + offset, j = i + bit;
        const C a = state[i], b = state[j];
        state[i] = gate.matrix[0] * a + gate.matrix[1] * b;
        state[j] = gate.matrix[2] * a + gate.matrix[3] * b;
      }
    }
  } else {
    const size_t control = size_t(1) << gate.control;
    for (size_t i = 0; i < size; ++i) {
      if (gate.kind == "CZ") {
        if ((i & bit) && (i & control))
          state[i] = -state[i];
      } else if (gate.kind == "CX") {
        if ((i & control) && !(i & bit))
          std::swap(state[i], state[i | bit]);
      } else if ((i & control) && !(i & bit))
        std::swap(state[i], state[i ^ control ^ bit]);
    }
  }
}

State copying(const State &state, const Gate &gate) {
  State out = state;
  const size_t bit = size_t(1) << gate.target;
  if (gate.single()) {
    for (size_t i = 0; i < state.size(); ++i)
      if (!(i & bit)) {
        const size_t j = i | bit;
        out[i] = gate.matrix[0] * state[i] + gate.matrix[1] * state[j];
        out[j] = gate.matrix[2] * state[i] + gate.matrix[3] * state[j];
      }
  } else {
    const size_t control = size_t(1) << gate.control;
    for (size_t i = 0; i < state.size(); ++i) {
      if (gate.kind == "CZ") {
        if ((i & bit) && (i & control))
          out[i] = -state[i];
      } else if (gate.kind == "CX") {
        if (i & control)
          out[i] = state[i ^ bit];
      } else if (bool(i & bit) != bool(i & control))
        out[i] = state[i ^ bit ^ control];
    }
  }
  return out;
}

State execute(int qubits, const std::vector<Gate> &gates, bool copy) {
  State state(size_t(1) << qubits);
  state[0] = 1.;
  for (const auto &gate : gates) {
    if (copy)
      state = copying(state, gate);
    else
      inplace(state, gate);
  }
  return state;
}

struct Difference {
  double max = 0, l2 = 0, fidelity = 0, norm = 0;
};
Difference compare(const State &a, const State &b) {
  Difference d;
  C inner = 0;
  double na = 0;
  for (size_t i = 0; i < a.size(); ++i) {
    const double e = std::abs(a[i] - b[i]);
    d.max = std::max(d.max, e);
    d.l2 += e * e;
    na += std::norm(a[i]);
    d.norm += std::norm(b[i]);
    inner += std::conj(a[i]) * b[i];
  }
  d.l2 = std::sqrt(d.l2);
  d.fidelity = std::norm(inner) / (na * d.norm);
  return d;
}

int main() {
  try {
    int n, m, batch, trials;
    if (!(std::cin >> n >> m >> batch >> trials) || n < 1 || n > 16 || m < 1 ||
        m > 512 || batch < 1 || batch > 256 || trials < 5 || trials > 31)
      throw std::runtime_error("Invalid bounded study dimensions");
    const unsigned long long work =
        (1ULL << n) * static_cast<unsigned long long>(m) * batch * trials;
    if (work > 150000000ULL)
      throw std::runtime_error("Study exceeds work limit");
    std::vector<Gate> gates;
    for (int i = 0; i < m; ++i) {
      Gate g;
      g.first = i;
      g.last = i;
      if (!(std::cin >> g.kind >> g.target >> g.control >> g.angle) ||
          g.target < 0 || g.target >= n || !std::isfinite(g.angle) ||
          std::abs(g.angle) > 8 * pi)
        throw std::runtime_error("Invalid gate fields");
      if (g.single()) {
        if (g.control != -1)
          throw std::runtime_error("Unexpected control");
      } else if (g.control < 0 || g.control >= n || g.control == g.target)
        throw std::runtime_error("Invalid control");
      g.matrix = matrix(g.kind, g.angle);
      gates.push_back(g);
    }
    std::string trailing;
    if (std::cin >> trailing)
      throw std::runtime_error("Trailing input");
    const auto start = Clock::now();
    auto fused = fuse(gates);
    const double compilation =
        std::chrono::duration<double, std::micro>(Clock::now() - start).count();
    std::array<State, 3> states = {execute(n, gates, true),
                                   execute(n, gates, false),
                                   execute(n, fused, false)};
    std::array<Difference, 3> differences;
    for (int k = 0; k < 3; ++k)
      differences[k] = compare(states[0], states[k]);
    for (const auto &d : differences)
      if (!std::isfinite(d.norm) || std::abs(d.norm - 1) > 1e-9 ||
          d.max > 1e-10)
        throw std::runtime_error("Kernel agreement failed");
    std::array<std::vector<double>, 3> times;
    // One untimed execution per path precedes balanced, rotating trial order.
    for (int trial = 0; trial < trials; ++trial)
      for (int slot = 0; slot < 3; ++slot) {
        const int k = (trial + slot) % 3;
        const auto t = Clock::now();
        State current;
        for (int j = 0; j < batch; ++j) {
          current = execute(n, k == 2 ? fused : gates, k == 0);
          consumed = current[0].real() + current.back().imag();
        }
        times[k].push_back(
            std::chrono::duration<double, std::micro>(Clock::now() - t)
                .count() /
            batch);
      }
    const char *names[] = {"copy-reference", "in-place", "fused"};
    std::cout << std::setprecision(17) << "{\"qubits\":" << n
              << ",\"gates\":" << m << ",\"batch\":" << batch
              << ",\"trials\":" << trials << ",\"state_bytes\":" << (16ULL << n)
              << ",\"fusion_compile_us\":" << compilation << ",\"kernels\":[";
    for (int k = 0; k < 3; ++k) {
      if (k)
        std::cout << ',';
      const auto &d = differences[k];
      std::cout << "{\"name\":\"" << names[k] << "\",\"operations\":"
                << (k == 2 ? fused.size() : gates.size())
                << ",\"max_amplitude_error\":" << d.max
                << ",\"l2_error\":" << d.l2 << ",\"norm\":" << d.norm
                << ",\"fidelity\":" << d.fidelity << ",\"samples_us\":[";
      for (size_t j = 0; j < times[k].size(); ++j) {
        if (j)
          std::cout << ',';
        std::cout << times[k][j];
      }
      std::cout << "]}";
    }
    std::cout << "],\"fusion_spans\":[";
    for (size_t j = 0; j < fused.size(); ++j) {
      if (j)
        std::cout << ',';
      std::cout << '[' << fused[j].first << ',' << fused[j].last << ']';
    }
    std::cout << "],\"state\":[";
    for (size_t i = 0; i < states[0].size(); ++i) {
      if (i)
        std::cout << ',';
      std::cout << '[' << states[0][i].real() << ',' << states[0][i].imag()
                << ']';
    }
    std::cout << "]}\n";
    return 0;
  } catch (const std::exception &e) {
    std::cerr << e.what() << '\n';
    return 2;
  }
}

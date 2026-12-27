#include <algorithm>
#include <bitset>
#include <iostream>
#include <random>
#include <string>
#include <vector>

using namespace std;
using B = bitset<160>;
int a[160];
vector<B> r;
vector<vector<int>> rc;
vector<int> by[160];
void setup(const string &s) {
  for (int i = 0; i < 160; i++)
    a[i] = s[i] - 48;
  for (int t = 0; t < 16; t++)
    for (int b = t; b < 16; b++)
      for (int l = 0; l < 10; l++)
        for (int e = l; e < 10; e++) {
          B f;
          int sum = 0;
          vector<int> v;
          for (int i = t; i <= b; i++)
            for (int j = l; j <= e; j++) {
              int k = i * 10 + j;
              f.set(k);
              sum += a[k];
              v.push_back(k);
            }
          if (sum < 10)
            continue;
          for (auto k : v)
            by[k].push_back(r.size());
          r.push_back(f);
          rc.push_back(v);
        }
}
// Cells still trapped must all count. Others may be present or already gone.
// A set left at the fixed point cannot have a first legal move touching it.
bool can(int j, B active) {
  int sum = 0;
  unsigned ways = 1;
  for (int i : rc[j])
    if (active[i]) {
      sum += a[i];
      if (sum > 10)
        return false;
    } else
      ways |= ways << a[i];
  return ways >> (10 - sum) & 1;
}
mt19937 mt(5);
B closure(B mask) {
  B active = mask;
  int n;
  do {
    n = active.count();
    for (int j = 0; j < r.size(); j++)
      if ((r[j] & ~mask).none() && (r[j] & active).any() && can(j, active))
        active &= ~r[j];
  } while (active.count() != n);
  return active;
}
// Reduce the trapped set with everything else allowed to disappear
// independently.
B grow(B mask, B trap, int target) {
  for (;;) {
    B old = trap;
    for (int i = 0; i < 160; ++i)
      if (trap[i]) {
        for (int j : by[i])
          if ((r[j] & ~mask).none() && can(j, trap)) {
            trap &= ~r[j];
            if (!trap[target])
              return trap;
            break;
          }
      }
    if (old == trap)
      return trap;
  }
}
int dist(int i, int j) { return abs(i % 10 - j % 10) + abs(i / 10 - j / 10); }
// Remove redundant barriers. Emit a necessary clause for each trapped cell:
// clearing that cell implies clearing at least one of the remaining barriers.
B mincut(B mask, B trap, int i) {
  vector<int> indices;
  for (int k = 0; k < 160; k++)
    if (!mask[k])
      indices.push_back(k);
  shuffle(indices.begin(), indices.end(), mt);
  stable_sort(indices.begin(), indices.end(),
              [&](int x, int y) { return dist(x, i) > dist(y, i); });
  for (int j : indices) {
    B tt = grow(B(mask).set(j), trap, i);
    if (tt[i]) {
      mask.set(j);
      trap = tt;
    }
  }
  return ~mask;
}
int main() {
  string digits, line;
  if (!(cin >> digits) || digits.size() != 160 ||
      digits.find_first_not_of("123456789") != string::npos)
    return 1;
  setup(digits);
  while (cin >> line) {
    if (line.size() != 160)
      return 1;
    B mask;
    for (int i = 0; i < 160; i++)
      if (line[i] == '1')
        mask.set(i);
    B trap = closure(mask);
    for (int i = 0; i < 160; i++)
      if (trap[i]) {
        B z = mincut(mask, trap, i);
        cout << -i - 1;
        for (int j = 0; j < 160; j++)
          if (z[j])
            cout << ' ' << j + 1;
        cout << " 0 ";
      }
    cout << endl;
  }
}

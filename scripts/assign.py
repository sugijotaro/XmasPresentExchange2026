#!/usr/bin/env python3
"""セントラルプレゼント交換2026 の振り分けを作る。

メンバー一覧の CSV から「誰が誰に渡すか」を決め、サイトが読む対応表 JSON
（{"渡す人のパートナーID": "渡す相手の名前"}）を書き出す。

ルール
- 自分には当たらない。全員がちょうど1回渡して、1回もらう。
- 全員が1つの輪でつながる（A→B→C→…→A）。2人だけで渡し合う組はできない。
- 渡す相手は、シフトの時間帯が重なる人にする。
- 去年と同じ「渡す→もらう」の組は使わない（last_year.csv を渡した場合）。
- 条件を全部満たす輪が無いときは、時間帯が重ならない組を最小限だけ許し、どの組がそうなったかを表示する。
  去年と同じ組はそれでも使わない（どうしても無理な場合はエラーにする）。

使い方
  python3 scripts/assign.py data/members.csv [--last-year data/last_year.csv] [--out private/assignments.json] [--seed 2026]

標準ライブラリだけで動く。実名入りの出力は既定で private/（.gitignore 済み）に書く。
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import random
import sys
from pathlib import Path

REQUIRED_COLUMNS = ("partner_id", "name", "shift")
KNOWN_SHIFTS = ("朝", "昼", "夜")
SHIFT_SEPARATORS = ("|", "｜", "/", "／", "、", ",", " ", "　")

# 重み。去年と同じ組は実質禁止、時間帯が重ならない組は1本ごとに1点。
COST_NO_OVERLAP = 1
COST_LAST_YEAR = 10_000


def read_csv(path: Path) -> list[dict[str, str]]:
    # Excel の「CSV UTF-8」は先頭に BOM が付くので utf-8-sig で読む
    with path.open(encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        if reader.fieldnames is None:
            raise SystemExit(f"{path}: 空のファイルです")
        reader.fieldnames = [name.strip() for name in reader.fieldnames]
        return [{k: (v or "").strip() for k, v in row.items() if k is not None} for row in reader]


def normalize_id(value: str) -> str:
    table = str.maketrans("０１２３４５６７８９", "0123456789")
    return value.translate(table).replace(" ", "").replace("　", "").replace("-", "")


def parse_shift(value: str) -> frozenset[str]:
    text = value
    for sep in SHIFT_SEPARATORS[1:]:
        text = text.replace(sep, SHIFT_SEPARATORS[0])
    return frozenset(part for part in (p.strip() for p in text.split("|")) if part)


def load_members(path: Path) -> list[dict]:
    rows = read_csv(path)
    missing = [c for c in REQUIRED_COLUMNS if rows and c not in rows[0]]
    if missing or not rows:
        raise SystemExit(f"{path}: 列 {', '.join(REQUIRED_COLUMNS)} が必要です（足りない列: {', '.join(missing) or 'データ行なし'}）")

    members, seen, errors = [], set(), []
    for line, row in enumerate(rows, start=2):
        pid, name, shift = normalize_id(row["partner_id"]), row["name"], parse_shift(row["shift"])
        if not pid and not name:
            continue  # 空行
        if not pid:
            errors.append(f"{line}行目: partner_id が空です")
        elif pid in seen:
            errors.append(f"{line}行目: partner_id {pid} が重複しています")
        if not name:
            errors.append(f"{line}行目: name が空です")
        if not shift:
            errors.append(f"{line}行目: shift が空です（朝|昼|夜 のように書いてください）")
        unknown = sorted(shift - set(KNOWN_SHIFTS))
        if unknown:
            print(f"注意: {line}行目の shift に想定外の値 {unknown} があります（同じ文字の人同士を「重なる」とみなします）", file=sys.stderr)
        seen.add(pid)
        members.append({"id": pid, "name": name, "shift": shift})
    if errors:
        raise SystemExit("メンバー一覧にエラーがあります:\n  " + "\n  ".join(errors))
    if len(members) < 3:
        raise SystemExit("1つの輪にするには3人以上必要です")
    return members


def load_last_year(path: Path | None, ids: set[str]) -> set[tuple[str, str]]:
    if path is None:
        return set()
    rows = read_csv(path)
    if rows and not {"giver_id", "receiver_id"} <= set(rows[0]):
        raise SystemExit(f"{path}: 列 giver_id, receiver_id が必要です")
    pairs = set()
    for row in rows:
        giver, receiver = normalize_id(row["giver_id"]), normalize_id(row["receiver_id"])
        if giver and receiver:
            pairs.add((giver, receiver))
    unknown = {p for pair in pairs for p in pair} - ids
    if unknown:
        print(f"注意: 去年のデータに今年いない ID が {len(unknown)} 件あります（無視します）", file=sys.stderr)
    return pairs


def shift_label(shift: frozenset[str]) -> str:
    order = {s: i for i, s in enumerate(KNOWN_SHIFTS)}
    return "|".join(sorted(shift, key=lambda s: (order.get(s, len(order)), s)))


def edge_cost(giver: dict, receiver: dict, last_year: set[tuple[str, str]]) -> int:
    cost = 0
    if not (giver["shift"] & receiver["shift"]):
        cost += COST_NO_OVERLAP
    if (giver["id"], receiver["id"]) in last_year:
        cost += COST_LAST_YEAR
    return cost


def cycle_cost(order: list[int], cost: list[list[int]]) -> int:
    n = len(order)
    return sum(cost[order[i]][order[(i + 1) % n]] for i in range(n))


def solve(members: list[dict], last_year: set[tuple[str, str]], rng: random.Random, restarts: int = 30, steps: int = 60_000) -> list[int]:
    """輪の並び（members の添字の列）を返す。order[i] が order[i+1] に渡す。焼きなましで総コストを最小化する。"""
    n = len(members)
    cost = [[edge_cost(a, b, last_year) if i != j else 10**9 for j, b in enumerate(members)] for i, a in enumerate(members)]
    best, best_cost = None, math.inf
    for _ in range(restarts):
        order = list(range(n))
        rng.shuffle(order)
        cur = cycle_cost(order, cost)
        temp = 2.0
        for step in range(steps):
            if cur == 0:
                break
            i, j = sorted(rng.sample(range(n), 2))
            cand = order[:]
            if rng.random() < 0.5:
                cand[i], cand[j] = cand[j], cand[i]  # 2人を入れ替える
            else:
                cand.insert(j, cand.pop(i))  # 1人を別の位置へ動かす
            c = cycle_cost(cand, cost)
            if c <= cur or rng.random() < math.exp((cur - c) / max(temp, 1e-6)):
                order, cur = cand, c
            temp = 2.0 * (1 - step / steps) + 0.01
        if cur < best_cost:
            best, best_cost = order[:], cur
        if best_cost == 0:
            break
    return best


def verify(order: list[int], n: int) -> None:
    assert sorted(order) == list(range(n)), "全員がちょうど1回ずつ入っていない"
    givers = {order[i]: order[(i + 1) % n] for i in range(n)}
    assert all(g != r for g, r in givers.items()), "自分に当たっている"
    assert sorted(givers.values()) == list(range(n)), "もらう回数が1回でない人がいる"
    # 1つの輪かどうか
    seen, cur = set(), order[0]
    while cur not in seen:
        seen.add(cur)
        cur = givers[cur]
    assert len(seen) == n, "1つの輪になっていない"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("members", type=Path, help="メンバー一覧 CSV（partner_id,name,shift）")
    parser.add_argument("--last-year", type=Path, help="去年の組み合わせ CSV（giver_id,receiver_id）")
    parser.add_argument("--out", type=Path, default=Path("private/assignments.json"), help="サイトが読む対応表 JSON の出力先（既定: private/assignments.json）")
    parser.add_argument("--check-out", type=Path, help="確認用 CSV の出力先（既定: --out と同じ場所の assignments_check.csv）")
    parser.add_argument("--seed", type=int, help="乱数の種。同じ種なら同じ結果になる（省略するとランダム）")
    args = parser.parse_args()

    members = load_members(args.members)
    ids = {m["id"] for m in members}
    last_year = load_last_year(args.last_year, ids)
    rng = random.Random(args.seed)

    order = solve(members, last_year, rng)
    n = len(members)
    verify(order, n)

    pairs = [(members[order[i]], members[order[(i + 1) % n]]) for i in range(n)]
    no_overlap = [(g, r) for g, r in pairs if not (g["shift"] & r["shift"])]
    repeated = [(g, r) for g, r in pairs if (g["id"], r["id"]) in last_year]
    if repeated:
        raise SystemExit("去年と同じ組を避けた輪が作れませんでした。メンバー一覧と去年のデータを確認してください。")

    args.out.parent.mkdir(parents=True, exist_ok=True)
    mapping = {g["id"]: r["name"] for g, r in sorted(pairs, key=lambda p: p[0]["id"])}
    args.out.write_text(json.dumps(mapping, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    check_out = args.check_out or args.out.with_name("assignments_check.csv")
    with check_out.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["順番", "渡す人ID", "渡す人", "渡す人の時間帯", "もらう人ID", "もらう人", "もらう人の時間帯", "時間帯が重なる"])
        for i, (g, r) in enumerate(pairs, start=1):
            w.writerow([i, g["id"], g["name"], shift_label(g["shift"]), r["id"], r["name"], shift_label(r["shift"]), "○" if g["shift"] & r["shift"] else "×"])

    print(f"{n}人の振り分けを作りました（1つの輪・自分には当たらない・去年と同じ組なし）")
    print(f"  サイト用: {args.out}")
    print(f"  確認用:   {check_out}")
    if no_overlap:
        print(f"注意: 時間帯が重ならない組が {len(no_overlap)} 組あります（条件を満たす輪が作れなかったため）:")
        for g, r in no_overlap:
            print(f"  {g['id']} → {r['id']}")
    else:
        print("  全員、時間帯が重なる相手に渡します")


if __name__ == "__main__":
    main()

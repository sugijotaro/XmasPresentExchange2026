// セントラルプレゼント交換2026
// パートナーIDから「自分が渡す相手」を表示する。照合はブラウザの中だけで行い、IDはどこにも送らない。
(function () {
  "use strict";

  // 対応表（{ "パートナーID": "名前" }）。リポジトリにはダミーだけを置き、本番は公開サーバー側で差し替える（README参照）。
  var DATA_URL = "./data/assignments.json";
  // 抽選演出の長さ（ミリ秒）
  var DRAW_MS = 2200;

  var app = document.getElementById("reward-app");
  var form = document.getElementById("partner-form");
  var input = document.getElementById("partner-id");
  var button = document.getElementById("spin-button");
  var result = document.getElementById("result");
  var resultBody = document.getElementById("result-body");

  var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var dataPromise = null;

  function loadData() {
    if (!dataPromise) {
      dataPromise = fetch(DATA_URL, { cache: "no-store", credentials: "omit" }).then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      });
      dataPromise.catch(function () {
        dataPromise = null; // 失敗したら次の操作で取り直す
      });
    }
    return dataPromise;
  }

  // 全角数字・空白・ハイフンを吸収する
  function normalizeId(value) {
    return String(value || "")
      .replace(/[０-９]/g, function (c) {
        return String.fromCharCode(c.charCodeAt(0) - 0xfee0);
      })
      .replace(/[\s\-ー－]/g, "");
  }

  function wait(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function showMessage(state, lines) {
    resultBody.textContent = "";
    lines.forEach(function (line) {
      resultBody.appendChild(el("p", "central-result-message", line));
    });
    result.dataset.state = state;
  }

  function showWinner(name) {
    resultBody.textContent = "";
    ["green-l", "red", "yellow", "white", "lime"].forEach(function (color, i) {
      var spark = el("span", "central-firework central-firework-" + (i + 1));
      spark.style.backgroundImage = 'url("./assets/images/firework-' + color + '.svg")';
      spark.setAttribute("aria-hidden", "true");
      resultBody.appendChild(spark);
    });
    resultBody.appendChild(el("p", "central-result-lead", "あなたがプレゼントを渡すのは…"));
    var ball = el("p", "central-result-ball");
    ball.appendChild(el("span", "central-result-name", name));
    ball.appendChild(el("span", "central-result-san", "さん"));
    resultBody.appendChild(ball);
    resultBody.appendChild(el("p", "central-result-foot", "何が欲しいか、LINEで聞いてみよう！💬"));
    result.dataset.state = "won";
  }

  function draw(event) {
    event.preventDefault();
    var id = normalizeId(input.value);
    input.value = id;
    if (!id) {
      showMessage("error", ["パートナーIDを入力してください！"]);
      input.focus();
      return;
    }
    if (!/^[0-9A-Za-z]+$/.test(id)) {
      showMessage("error", ["パートナーIDは数字で入力してね！"]);
      input.focus();
      return;
    }

    button.disabled = true;
    input.blur();
    result.dataset.state = "drawing";
    result.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });

    Promise.all([loadData(), wait(reduceMotion ? 300 : DRAW_MS)])
      .then(function (values) {
        var data = values[0];
        var name = Object.prototype.hasOwnProperty.call(data, id) ? data[id] : null;
        if (typeof name === "string" && name) {
          showWinner(name);
        } else {
          showMessage("error", ["該当するIDが見つかりません。", "入力まちがってない？"]);
        }
      })
      .catch(function () {
        showMessage("error", ["データの読み込みに失敗しました。", "少し時間をおいてもう一度試してね。"]);
      })
      .then(function () {
        button.disabled = false;
      });
  }

  // スクロールで下からフェードイン（元ページの演出と同じ data-reveal を使う）
  function setupReveal() {
    if (!("IntersectionObserver" in window) || reduceMotion) return;
    var targets = [".welcome", "#prize-detail", "#entry", "#howto"]
      .map(function (s) {
        return app.querySelector(s);
      })
      .filter(Boolean);
    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          entry.target.dataset.reveal = "shown";
          observer.unobserve(entry.target);
        });
      },
      { rootMargin: "0px 0px -10% 0px" }
    );
    var landing = location.hash ? document.getElementById(location.hash.slice(1)) : null;
    targets.forEach(function (target) {
      if (landing && target.contains(landing)) return;
      target.dataset.reveal = "waiting";
      observer.observe(target);
    });
  }

  form.addEventListener("submit", draw);
  input.addEventListener("focus", loadData, { once: true }); // 入力し始めたら先に読み込んでおく
  setupReveal();
})();

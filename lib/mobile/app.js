"use strict";
(() => {
  // src/mobile/app.ts
  var base = new URL("./", location.href);
  var pair = document.querySelector("#pair");
  var chooser = document.querySelector("#choose-session");
  var select = document.querySelector("#session-select");
  var changeSession = document.querySelector("#change-session");
  var choosing = false;
  var lastSession = "";
  var loadingSessions = false;
  var loadedSessions = false;
  async function loadSessions() {
    if (loadingSessions || loadedSessions) return;
    loadingSessions = true;
    try {
      const reply = await call("sessions");
      if (!reply.ok) throw new Error();
      const { sessions } = await reply.json();
      select.replaceChildren(new Option("\u8BF7\u9009\u62E9\u4F1A\u8BDD", ""), ...sessions.map((row) => new Option(row.title, row.id)));
      if (lastSession) select.value = lastSession;
      loadedSessions = true;
    } catch {
      message("\u65E0\u6CD5\u8BFB\u53D6\u4F1A\u8BDD");
    } finally {
      loadingSessions = false;
    }
  }
  var sending = document.querySelector("#send");
  var title = document.querySelector("#session");
  var note = document.querySelector("#notice");
  var logs = document.querySelector("#logs");
  var messages = document.querySelector("#messages");
  var draft = document.querySelector("#draft");
  var install = document.querySelector("#install");
  var pending = false;
  var paired = false;
  var cookieRefreshedAt = 0;
  var fingerprints = "";
  var messageFingerprint = "";
  var notification = document.querySelector("#notifications");
  var pushReady;
  var preparingPush = false;
  var request;
  var installPrompt;
  function local(path) {
    return new URL(path, base);
  }
  function message(text) {
    note.textContent = text;
  }
  function key() {
    return globalThis.crypto?.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, "0")).join("");
  }
  async function call(path, input) {
    return fetch(local(path), input === void 0 ? { cache: "no-store" } : {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-DSH-Gateway-Intent": "1", "X-DSH-Gateway-Path": base.pathname },
      body: JSON.stringify(input)
    });
  }
  async function poll() {
    try {
      const refreshCookie = Date.now() - cookieRefreshedAt >= 24 * 60 * 6e4;
      const response = refreshCookie ? await fetch(local("state"), { cache: "no-store", headers: {
        "X-DSH-Gateway-Renew": "1",
        "X-DSH-Gateway-Path": base.pathname
      } }) : await call("state");
      paired = response.ok;
      if (paired && refreshCookie) cookieRefreshedAt = Date.now();
      pair.hidden = paired;
      sending.hidden = true;
      chooser.hidden = true;
      changeSession.hidden = true;
      notification.hidden = !paired || location.protocol !== "https:" || !isSecureContext || !("Notification" in window) || !("PushManager" in window);
      if (!notification.hidden && !preparingPush && !pushReady) {
        preparingPush = true;
        void Promise.all([navigator.serviceWorker.ready, call("push-key").then(async (r) => {
          if (!r.ok) throw new Error();
          const data = await r.json();
          const b64 = String(data.key).replace(/-/g, "+").replace(/_/g, "/");
          return Uint8Array.from(atob(b64 + "=".repeat((4 - b64.length % 4) % 4)), (c) => c.charCodeAt(0));
        })]).then(([registration, key2]) => {
          pushReady = { registration, key: key2 };
          return registration.pushManager.getSubscription();
        }).then((sub) => {
          if (sub) notification.textContent = "\u5173\u95ED\u901A\u77E5";
        }).catch(() => {
        }).finally(() => {
          preparingPush = false;
        });
      }
      if (!paired) {
        pair.hidden = response.status !== 401;
        title.textContent = "\u9A8C\u8BC1\u8BBE\u5907";
        logs.hidden = true;
        messages.replaceChildren();
        loadedSessions = false;
        if (response.status === 403) message("\u6B64\u5730\u5740\u672A\u83B7\u51C6\u8BBF\u95EE");
        return;
      }
      const status = await response.json();
      if ((status.session?.id ?? "") !== lastSession) {
        lastSession = status.session?.id ?? "";
        messageFingerprint = "";
        messages.replaceChildren();
      }
      if (!status.session || choosing) {
        chooser.hidden = status.phase !== "ready";
        if (!chooser.hidden) void loadSessions();
        title.textContent = "\u9009\u62E9\u4F1A\u8BDD";
      } else {
        title.textContent = status.session.title;
        sending.hidden = false;
        changeSession.hidden = false;
      }
      if (status.phase === "ready") message("");
      else if (status.phase === "restarting") message("DSH \u6B63\u5728\u91CD\u542F");
      else if (status.phase === "failed") message("DSH \u542F\u52A8\u5931\u8D25");
      else message("\u7B49\u5F85 DSH \u8FDE\u63A5");
      sending.querySelector("button").disabled = status.phase !== "ready" || pending;
      const rendered = status.lines?.map((line) => line.text).join("\n") ?? "";
      if (rendered !== fingerprints) {
        logs.textContent = rendered;
        fingerprints = rendered;
      }
      logs.hidden = !rendered || status.phase === "ready";
      if (status.latest) {
        const next = JSON.stringify(status.latest);
        if (next !== messageFingerprint) {
          messages.replaceChildren(...status.latest.map((item) => {
            const paragraph = document.createElement("p");
            paragraph.dataset.role = item.role;
            paragraph.textContent = item.text;
            return paragraph;
          }));
          messageFingerprint = next;
        }
      }
    } catch {
      message("\u8FDE\u63A5\u65AD\u5F00\uFF0C\u6B63\u5728\u91CD\u8BD5");
    } finally {
      setTimeout(poll, 1250);
    }
  }
  changeSession.addEventListener("click", () => {
    choosing = true;
    loadedSessions = false;
    chooser.hidden = false;
    sending.hidden = true;
    void loadSessions();
  });
  chooser.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!select.value) return;
    const button = chooser.querySelector("button");
    button.disabled = true;
    void call("session", { id: select.value }).then(async (reply) => {
      if (!reply.ok) throw new Error();
      const result = await reply.json();
      choosing = false;
      chooser.hidden = true;
      title.textContent = result.session.title;
      messages.replaceChildren();
      messageFingerprint = "";
    }).catch(() => message("\u65E0\u6CD5\u6253\u5F00\u4F1A\u8BDD")).finally(() => {
      button.disabled = false;
    });
  });
  var token = new URLSearchParams(location.hash.slice(1)).get("invite");
  if (token !== null) {
    const input = pair.elements.namedItem("invite");
    input.value = token;
    history.replaceState(null, "", location.pathname + location.search);
  }
  pair.addEventListener("submit", (event) => {
    event.preventDefault();
    const fields = new FormData(pair);
    const button = pair.querySelector("button");
    button.disabled = true;
    void call("pair", { invitation: String(fields.get("invite") ?? "").trim(), name: fields.get("name") }).then(async (r) => {
      if (!r.ok) {
        const { error } = await r.json().catch(() => ({}));
        if (error === "invalid-invitation") message("\u914D\u5BF9\u7801\u65E0\u6548\u3001\u5DF2\u8FC7\u671F\u6216\u5DF2\u4F7F\u7528\uFF0C\u8BF7\u91CD\u65B0\u751F\u6210\u3002");
        else if (error === "address-not-allowed") message("\u6B64\u5730\u5740\u672A\u83B7\u51C6\u8BBF\u95EE\u3002");
        else if (error === "insecure-remote-access") message("\u5C40\u57DF\u7F51\u76F4\u8FDE\u53EF\u4F7F\u7528 HTTP\uFF0C\u8FDC\u7A0B\u8BBF\u95EE\u8BF7\u4F7F\u7528 HTTPS\u3002");
        else if (error === "same-origin-required") message("\u8BF7\u5728\u5F53\u524D\u7F51\u5173\u9875\u9762\u5B8C\u6210\u914D\u5BF9\u3002");
        else if (r.status === 429) message("\u914D\u5BF9\u5C1D\u8BD5\u8FC7\u591A\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002");
        else message("\u6682\u65F6\u65E0\u6CD5\u914D\u5BF9\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002");
        return;
      }
      paired = true;
      pair.reset();
      pair.hidden = true;
      message("\u914D\u5BF9\u6210\u529F");
    }).catch(() => message("\u6682\u65F6\u65E0\u6CD5\u914D\u5BF9\uFF0C\u8BF7\u68C0\u67E5\u8FDE\u63A5\u540E\u91CD\u8BD5\u3002")).finally(() => {
      button.disabled = false;
    });
  });
  sending.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = draft.value.trim();
    if (!text || !paired || pending) return;
    request = request?.text === text ? request : { text, id: key() };
    pending = true;
    const button = sending.querySelector("button");
    button.disabled = true;
    void call("message", request).then((r) => {
      if (!r.ok) throw new Error();
      if (draft.value.trim() === text) draft.value = "";
      request = void 0;
    }).catch(() => message("\u6D88\u606F\u672A\u786E\u8BA4\u53D1\u9001\uFF0C\u91CD\u8FDE\u540E\u53EF\u91CD\u8BD5")).finally(() => {
      pending = false;
      button.disabled = false;
    });
  });
  window.addEventListener("beforeinstallprompt", (event) => {
    const prompt = event;
    if (typeof prompt.prompt !== "function") return;
    prompt.preventDefault();
    installPrompt = prompt;
  });
  install.addEventListener("click", () => {
    if (installPrompt) {
      void installPrompt.prompt();
      return;
    }
    message("\u5728 Safari \u7684\u5206\u4EAB\u83DC\u5355\u4E2D\u9009\u62E9\u300C\u6DFB\u52A0\u5230\u4E3B\u5C4F\u5E55\u300D\u3002");
  });
  if (isSecureContext && "serviceWorker" in navigator) {
    void navigator.serviceWorker.register(local("worker.js")).catch(() => {
    });
  }
  notification.addEventListener("click", () => {
    if (!pushReady || !paired) {
      message("\u901A\u77E5\u5C1A\u672A\u5C31\u7EEA");
      return;
    }
    notification.disabled = true;
    const { registration, key: key2 } = pushReady;
    const disable = notification.textContent === "\u5173\u95ED\u901A\u77E5";
    const action = disable ? registration.pushManager.getSubscription().then(async (sub) => {
      await sub?.unsubscribe();
      const reply = await call("push-off", {});
      if (!reply.ok) throw new Error();
      notification.textContent = "\u5F00\u542F\u901A\u77E5";
    }) : registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key2 }).then(async (sub) => {
      const reply = await call("push", sub.toJSON());
      if (!reply.ok) {
        await sub.unsubscribe();
        throw new Error();
      }
      notification.textContent = "\u5173\u95ED\u901A\u77E5";
    });
    void action.catch(() => message("\u8BF7\u628A\u7F51\u9875\u6DFB\u52A0\u5230\u4E3B\u5C4F\u5E55\u540E\u6253\u5F00\uFF0C\u5E76\u5141\u8BB8\u53D1\u9001\u901A\u77E5\u3002")).finally(() => {
      notification.disabled = false;
    });
  });
  void poll();
})();

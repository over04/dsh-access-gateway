"use strict";
(() => {
  // src/shared/gateway-config.ts
  var gatewayPackage = "dsh-universal-restart";
  var gatewayTitle = "DSH \u8BBF\u95EE\u7F51\u5173";
  var ownerSettingsPath = "/api/dsh-access-gateway/settings";

  // src/client/gateway/settings.ts
  function zh() {
    return (document.documentElement.lang || navigator.language).toLowerCase().startsWith("zh");
  }
  function ownerSettingsUrl() {
    const url = new URL(ownerSettingsPath.slice(1), document.baseURI);
    return url.origin === location.origin ? url.pathname : ownerSettingsPath;
  }
  function registerGatewaySettings(ctx, runtimeRequire) {
    ctx.inject?.(["slots"], (scope) => {
      if (!scope.slots) return;
      const slots = scope.slots;
      let react;
      try {
        react = runtimeRequire("react");
      } catch {
        return;
      }
      if (!react || typeof react.createElement !== "function") return;
      const h = react.createElement;
      const label = (cn, en) => zh() ? cn : en;
      const fieldStyle = { display: "flex", flexDirection: "column", gap: "6px", marginBlock: "12px" };
      const inputStyle = {
        border: "1px solid var(--dsw-alias-border-l2)",
        borderRadius: "8px",
        padding: "8px 10px",
        color: "inherit",
        background: "var(--dsw-alias-bg-module-platform)",
        width: "100%",
        font: "inherit"
      };
      const Settings = ({ view }) => {
        const [settings, setSettings] = react.useState(null);
        const [allowedHosts, setAllowedHosts] = react.useState("");
        const [feedback, setFeedback] = react.useState("");
        const [pending, setPending] = react.useState(false);
        const [external, setExternal] = react.useState("");
        const [session, setSession] = react.useState("");
        const [invitation, setInvitation] = react.useState("");
        const request = (body) => fetch(ownerSettingsUrl(), {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-DSH-Restart-Confirm": "1" },
          body: JSON.stringify(body)
        });
        const invite = () => {
          if (!session || !external) return;
          setInvitation("");
          void request({ action: "invite", sessionId: session, publicUrl: external }).then(async (r) => {
            if (!r.ok) throw new Error();
            const row = await r.json();
            setInvitation(row.url);
          }).catch(() => setFeedback(label("\u672A\u80FD\u521B\u5EFA\u914D\u5BF9\u94FE\u63A5\u3002\u8BF7\u68C0\u67E5\u5171\u4EAB\u5730\u5740\u4E0E\u4F1A\u8BDD\u3002", "Could not create the pairing link. Check the address and session.")));
        };
        const revoke = (deviceId) => {
          void request({ action: "revoke", deviceId }).then(async (r) => {
            if (!r.ok) throw new Error();
            const reply = await r.json();
            setSettings((old) => old && { ...old, devices: reply.devices ?? [] });
          }).catch(() => setFeedback(label("\u672A\u80FD\u79FB\u9664\u8BBE\u5907", "Could not remove the device.")));
        };
        react.useEffect(() => {
          if (view !== "page") return;
          const controller = new AbortController();
          void fetch(ownerSettingsUrl(), { cache: "no-store", signal: controller.signal }).then(async (r) => {
            if (!r.ok) throw new Error(String(r.status));
            const value = await r.json();
            setSettings(value);
            if (value.platform === "web" && /^https?:$/.test(location.protocol)) setExternal(new URL("./", document.baseURI).href);
            setSession(value.sessions?.[0]?.id ?? "");
            setAllowedHosts(value.preferences.allowedHosts.join("\n"));
          }).catch(() => {
            if (!controller.signal.aborted) setFeedback(label("\u65E0\u6CD5\u8BFB\u53D6\u7F51\u5173\u8BBE\u7F6E", "Gateway settings are unavailable."));
          });
          return () => controller.abort();
        }, [view]);
        if (view === "summary") return h("span", null, label("\u5171\u4EAB DSH \u7F51\u9875\u5E76\u7BA1\u7406\u8BBF\u95EE\u8303\u56F4\u3002", "Share your DSH web entry and manage access."));
        const save = (evt) => {
          evt.preventDefault();
          if (!settings || pending) return;
          setPending(true);
          setFeedback("");
          const values = { ...settings.preferences, allowedHosts: allowedHosts.split(/[\n,，]+/).map((x) => x.trim()).filter(Boolean) };
          void fetch(ownerSettingsUrl(), {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-DSH-Restart-Confirm": "1" },
            body: JSON.stringify({ revision: settings.revision, preferences: values })
          }).then(async (r) => {
            if (!r.ok) {
              const body = await r.json().catch(() => ({}));
              const feedback2 = body.error === "invalid-host" ? label("\u8BF7\u8F93\u5165\u5355\u72EC\u7684\u57DF\u540D\u6216 IP\uFF0C\u4E0D\u5E26\u534F\u8BAE\u3001\u7AEF\u53E3\u6216\u901A\u914D\u7B26\u3002", "Enter DNS names or IP addresses, without schemes, ports or wildcards.") : body.error === "settings-conflict" ? label("\u8BBE\u7F6E\u5DF2\u5728\u5176\u4ED6\u9875\u9762\u4FEE\u6539\u3002\u91CD\u65B0\u6253\u5F00\u6B64\u9875\u518D\u4FDD\u5B58\u3002", "Settings changed elsewhere. Reopen this page before saving.") : label("\u672A\u80FD\u4FDD\u5B58\uFF0C\u8BF7\u68C0\u67E5\u5171\u4EAB\u5730\u5740\u548C\u7AEF\u53E3\u3002", "Could not save. Check the sharing addresses and port.");
              throw new Error(feedback2);
            }
            const updated = await r.json();
            setSettings(updated);
            if (!session) setSession(updated.sessions?.[0]?.id ?? "");
            setAllowedHosts(updated.preferences.allowedHosts.join("\n"));
            setFeedback(label("\u5DF2\u4FDD\u5B58", "Saved"));
          }).catch((error) => setFeedback(String(error?.message ?? error))).finally(() => setPending(false));
        };
        const pref = (change) => setSettings((old) => old && { ...old, preferences: { ...old.preferences, ...change } });
        return h(
          "form",
          { onSubmit: save, "data-dsh-access-gateway-settings": "", style: { maxWidth: "620px" } },
          h("h3", null, label(gatewayTitle, "DSH Access Gateway")),
          settings ? h(
            "div",
            null,
            h(
              "label",
              { style: { display: "inline-flex", gap: "8px", alignItems: "center" } },
              h("input", {
                type: "checkbox",
                checked: settings.preferences.sharing,
                onChange: (e) => pref({ sharing: e.currentTarget.checked })
              }),
              label("\u5F00\u542F\u7F51\u9875\u5171\u4EAB", "Share the web interface")
            ),
            settings.platform === "web" ? h("p", null, label("Web \u7F51\u5173\u6CBF\u7528\u539F\u7AEF\u53E3", "Web keeps its original port") + (settings.webPort === null ? "" : " \xB7 " + settings.webPort)) : h(
              "div",
              null,
              h("label", { style: fieldStyle }, label("\u5171\u4EAB\u7AEF\u53E3", "Sharing port"), h("input", {
                type: "number",
                min: 1024,
                max: 65535,
                required: true,
                style: inputStyle,
                value: Number.isFinite(settings.preferences.desktopPort) ? settings.preferences.desktopPort : "",
                onChange: (e) => pref({ desktopPort: e.currentTarget.valueAsNumber })
              })),
              h("label", { style: fieldStyle }, label("\u76D1\u542C\u5730\u5740", "Listen address"), h("input", {
                type: "text",
                required: true,
                style: inputStyle,
                value: settings.preferences.bindAddress,
                onChange: (e) => pref({ bindAddress: e.currentTarget.value })
              })),
              h("label", { style: fieldStyle }, label("HTTPS \u8BC1\u4E66\u6587\u4EF6", "HTTPS certificate file"), h("input", {
                type: "text",
                style: inputStyle,
                value: settings.preferences.tlsCertificate ?? "",
                onChange: (e) => pref({ tlsCertificate: e.currentTarget.value })
              })),
              h("label", { style: fieldStyle }, label("HTTPS \u79C1\u94A5\u6587\u4EF6", "HTTPS key file"), h("input", {
                type: "text",
                style: inputStyle,
                value: settings.preferences.tlsKey ?? "",
                onChange: (e) => pref({ tlsKey: e.currentTarget.value })
              }))
            ),
            h("label", { style: fieldStyle }, label("\u5141\u8BB8\u8BBF\u95EE\u7684\u57DF\u540D\u6216 IP", "Allowed domains or IP addresses"), h("textarea", {
              rows: 4,
              spellCheck: false,
              style: inputStyle,
              value: allowedHosts,
              placeholder: label("\u6BCF\u884C\u4E00\u9879", "One address per line"),
              onChange: (e) => setAllowedHosts(e.currentTarget.value)
            })),
            h("button", { type: "submit", disabled: pending }, label("\u4FDD\u5B58", "Save")),
            settings.sessions ? h(
              "div",
              { style: { marginTop: "24px" } },
              h("h4", null, label("\u8BBE\u5907\u914D\u5BF9", "Pair a device")),
              h("label", { style: fieldStyle }, label("\u5171\u4EAB\u7F51\u5740", "Shared URL"), h("input", {
                type: "url",
                style: inputStyle,
                value: external,
                placeholder: "https://dsh.example.com/",
                onChange: (e) => setExternal(e.currentTarget.value)
              })),
              h("label", { style: fieldStyle }, label("\u7ED1\u5B9A\u4F1A\u8BDD", "Bound session"), h(
                "select",
                {
                  value: session,
                  style: inputStyle,
                  onChange: (e) => setSession(e.currentTarget.value)
                },
                h("option", { value: "" }, label("\u9009\u62E9\u4F1A\u8BDD", "Select session")),
                ...settings.sessions.map((row) => h("option", { key: row.id, value: row.id }, row.title))
              )),
              h("button", { type: "button", disabled: !session || !external, onClick: invite }, label("\u751F\u6210\u914D\u5BF9\u94FE\u63A5", "Create pairing link")),
              invitation ? h("input", {
                value: invitation,
                readOnly: true,
                style: inputStyle,
                "aria-label": label("\u914D\u5BF9\u94FE\u63A5", "Pairing link"),
                onFocus: (e) => e.currentTarget.select()
              }) : null,
              ...(settings.devices ?? []).map((device) => h(
                "p",
                { key: device.id },
                device.name + " \xB7 " + device.session.title + " ",
                h("button", { type: "button", onClick: () => revoke(device.id) }, label("\u79FB\u9664\u8BBE\u5907", "Remove device"))
              ))
            ) : null
          ) : null,
          feedback ? h("p", { role: "status" }, feedback) : null
        );
      };
      slots.inject("plugins.bundle.config", () => slots.register(
        { name: "plugins.bundle.config", key: gatewayPackage },
        Settings
      ));
      scope.effect(() => {
        let current = null;
        let target = null;
        let frame = 0;
        function mount2() {
          frame = 0;
          const anchors = [...document.querySelectorAll("button[data-sidebar-opener], button[data-sidebar-toggle]")];
          const match = anchors.find((el) => el.getClientRects().length > 0) ?? null;
          if (target === match && current?.isConnected) return;
          current?.remove();
          target = match;
          if (!match) return;
          const button = document.createElement("button");
          current = button;
          button.type = "button";
          button.setAttribute("data-dsh-access-gateway-shortcut", "");
          button.setAttribute("aria-label", label(gatewayTitle, "DSH Access Gateway"));
          button.title = label(gatewayTitle, "DSH Access Gateway");
          button.textContent = "\u2197";
          button.style.cssText = "min-width:28px;min-height:28px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;cursor:pointer";
          button.addEventListener("click", (event) => {
            if (event.isTrusted) scope.get?.("pluginNavigation")?.openBundle(gatewayPackage);
          });
          match.after(button);
        }
        const schedule = () => {
          if (!frame) frame = requestAnimationFrame(mount2);
        };
        const observer = new MutationObserver(schedule);
        observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-expanded", "hidden"] });
        schedule();
        return () => {
          observer.disconnect();
          cancelAnimationFrame(frame);
          current?.remove();
        };
      }, "gateway settings shortcut");
    });
  }

  // src/client/index.ts
  var endpoint = "/api/dsh-universal-restart";
  function webEndpoint(path) {
    const target = new URL(path.slice(1), document.baseURI);
    return target.origin === location.origin ? target.pathname : path;
  }
  function restartPalette() {
    const sample = document.createElement("span");
    sample.hidden = true;
    document.body.append(sample);
    try {
      const palette = ["bg-base", "label-primary", "label-secondary", "border-l2", "bg-module-platform", "brand-primary"];
      return palette.map((name) => {
        sample.style.color = `var(--dsw-alias-${name})`;
        return getComputedStyle(sample).color;
      }).join(";");
    } finally {
      sample.remove();
    }
  }
  var marker = "data-dsh-universal-restart";
  var triggerSelector = 'button[data-signed-out][aria-haspopup="menu"][aria-expanded="true"]';
  var menuRows = 'button[role="menuitem"]';
  function nativeRows(menu) {
    return [...menu.querySelectorAll(menuRows)].filter((item) => item.closest('[role="menu"]') === menu && !item.hasAttribute(marker));
  }
  var dialogCss = `
dialog[${marker}] { box-sizing:border-box; width:min(100% - 32px, 380px); max-height:calc(100dvh - 32px); padding:20px; border:1px solid var(--dsw-alias-border-neutral, GrayText); border-radius:16px; color:var(--dsw-alias-label-primary, CanvasText); background:var(--dsw-specific-input-major, Canvas); box-shadow:0 12px 42px #0003; }
dialog[${marker}]::backdrop { background:#0005; }
dialog[${marker}] h2 { font:600 17px/1.4 system-ui; margin:0 0 8px; }
dialog[${marker}] p { font:14px/1.5 system-ui; margin:0 0 16px; }
dialog[${marker}] footer { display:flex; gap:8px; justify-content:flex-end; }
dialog[${marker}] button { border:1px solid var(--dsw-alias-border-neutral, GrayText); border-radius:8px; padding:8px 14px; font:inherit; color:inherit; background:transparent; cursor:pointer; }
dialog[${marker}] button:last-child { color:Canvas; background:CanvasText; }
dialog[${marker}] button:disabled { opacity:.55; cursor:default; }
`;
  function strings() {
    return (document.documentElement.lang || navigator.language).toLowerCase().startsWith("zh") ? {
      restart: "\u91CD\u542F",
      question: "\u91CD\u542F DSH\uFF1F",
      description: "\u6B63\u5728\u8FD0\u884C\u7684\u4EFB\u52A1\u4F1A\u4E2D\u65AD\u3002",
      desktopDescription: "\u5C06\u5F3A\u5236\u7ED3\u675F\u684C\u9762\u5E94\u7528\u53CA Host\uFF0C\u518D\u91CD\u65B0\u542F\u52A8\u3002\u6B63\u5728\u8FD0\u884C\u7684\u4EFB\u52A1\u4F1A\u4E2D\u65AD\uFF0C\u672A\u4FDD\u5B58\u5185\u5BB9\u53EF\u80FD\u4E22\u5931\u3002",
      cancel: "\u53D6\u6D88",
      wait: "\u6B63\u5728\u7B49\u5F85 DSH \u91CD\u65B0\u542F\u52A8\u2026",
      failed: "\u672A\u80FD\u786E\u8BA4\u91CD\u542F\uFF0C\u8BF7\u68C0\u67E5 DSH \u8FDB\u7A0B\u3002",
      reconnect: "DSH \u5DF2\u65AD\u5F00\uFF0C\u8BF7\u4ECE\u542F\u52A8\u5165\u53E3\u91CD\u65B0\u8FDE\u63A5\u3002"
    } : {
      restart: "Restart",
      question: "Restart DSH?",
      description: "Running tasks will be interrupted.",
      desktopDescription: "DSH Desktop and its Host will be force-closed and reopened. Running tasks will be interrupted and unsaved changes may be lost.",
      cancel: "Cancel",
      wait: "Waiting for DSH to restart\u2026",
      failed: "Restart was not confirmed. Check the DSH process.",
      reconnect: "DSH disconnected. Reconnect from its launch entry."
    };
  }
  function jsonRecord(value) {
    return typeof value === "object" && value !== null ? value : {};
  }
  function restartIcon() {
    const ns = "http://www.w3.org/2000/svg";
    const icon = document.createElementNS(ns, "svg");
    icon.setAttribute("viewBox", "0 0 16 16");
    icon.setAttribute("width", "14");
    icon.setAttribute("height", "14");
    icon.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", "M13 6a5 5 0 1 0 .1 4M13 2.8V6H9.8");
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "1.4");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    icon.append(path);
    return icon;
  }
  function mount() {
    const controller = new AbortController();
    let frame = 0;
    let row = null;
    let currentDialog = null;
    let available = false;
    let isDesktop = false;
    const style = document.createElement("style");
    style.textContent = dialogCss;
    document.head.append(style);
    const disposeRow = () => {
      if (row?.parentElement?.hasAttribute(marker)) row.parentElement.remove();
      else row?.remove();
      row = null;
    };
    const makeDialog = (trigger) => {
      if (currentDialog || controller.signal.aborted) return;
      const t = strings();
      const dialog = document.createElement("dialog");
      currentDialog = dialog;
      dialog.setAttribute(marker, "");
      const title = document.createElement("h2");
      title.id = "dsh-universal-restart-title";
      dialog.setAttribute("aria-labelledby", title.id);
      title.textContent = t.question;
      const detail = document.createElement("p");
      detail.setAttribute("role", "status");
      detail.textContent = isDesktop ? t.desktopDescription : t.description;
      const actions = document.createElement("footer");
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.textContent = t.cancel;
      const confirm = document.createElement("button");
      confirm.type = "button";
      confirm.textContent = t.restart;
      actions.append(cancel, confirm);
      dialog.append(title, detail, actions);
      document.body.append(dialog);
      dialog.addEventListener("close", () => {
        dialog.remove();
        if (currentDialog === dialog) currentDialog = null;
        trigger.focus({ preventScroll: true });
      }, { once: true });
      cancel.addEventListener("click", () => dialog.close());
      dialog.addEventListener("cancel", (event) => {
        if (cancel.disabled) event.preventDefault();
      });
      confirm.addEventListener("click", (event) => {
        if (!event.isTrusted) return;
        confirm.disabled = true;
        cancel.disabled = true;
        detail.textContent = t.wait;
        void (async () => {
          const headers = { "X-DSH-Restart-Confirm": "1" };
          if (isDesktop) {
            const intent = await fetch(endpoint, {
              cache: "no-store",
              credentials: "same-origin",
              headers: { "X-DSH-Restart-Intent": "1" },
              signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6500)])
            });
            const { ticket } = jsonRecord(await intent.json());
            if (!intent.ok || typeof ticket !== "string") throw new Error("Desktop confirmation ticket not issued");
            headers["X-DSH-Restart-Ticket"] = ticket;
          }
          if (!isDesktop) {
            const returnTo = location.pathname + location.search + location.hash;
            if (/^[\x21-\x7e]{1,4096}$/.test(returnTo)) headers["X-DSH-Restart-Return"] = returnTo;
            const scheme = document.documentElement.style.colorScheme;
            if (scheme === "light" || scheme === "dark") headers["X-DSH-Restart-Theme"] = scheme;
            headers["X-DSH-Restart-Palette"] = restartPalette();
            headers["X-DSH-Restart-Progress-Path"] = webEndpoint(endpoint + "/progress");
            headers["X-DSH-Restart-Lang"] = t.restart === "\u91CD\u542F" ? "zh" : "en";
          }
          const res = await fetch(isDesktop ? endpoint : webEndpoint(endpoint), {
            method: "POST",
            headers,
            credentials: "same-origin",
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6500)])
          });
          const { instance, progress } = jsonRecord(await res.json());
          if (res.status !== 202 || typeof instance !== "string") throw new Error("Restart request was not accepted");
          if (!isDesktop && progress === endpoint + "/progress") {
            location.replace(webEndpoint(progress));
            return;
          }
          const deadline = Date.now() + 45e3;
          let signedOut = false;
          while (Date.now() < deadline && dialog.open && !controller.signal.aborted) {
            await new Promise((resolve) => setTimeout(resolve, 500));
            const check = await fetch(isDesktop ? endpoint : webEndpoint(endpoint), {
              cache: "no-store",
              credentials: "same-origin",
              signal: AbortSignal.any([controller.signal, AbortSignal.timeout(1800)])
            }).catch(() => null);
            if (check?.ok) {
              const result = jsonRecord(await check.json().catch(() => null));
              if (typeof result.instance === "string" && result.instance !== instance) {
                if (dialog.open && !controller.signal.aborted) location.reload();
                return;
              }
            } else if (check?.status === 401 || check?.status === 403) signedOut = true;
          }
          if (signedOut) {
            detail.textContent = t.reconnect;
            cancel.disabled = false;
            return;
          }
          throw new Error("The original DSH process did not recover");
        })().catch(() => {
          if (!dialog.open) return;
          detail.textContent = t.failed;
          cancel.disabled = false;
        });
      }, { once: true });
      dialog.showModal();
      cancel.focus();
    };
    const reconcile = () => {
      const triggers = [...document.querySelectorAll(triggerSelector)].filter((button) => button.getClientRects().length > 0);
      if (!available || triggers.length !== 1) {
        disposeRow();
        return;
      }
      const trigger = triggers[0];
      const candidates = [...document.querySelectorAll('[role="menu"][data-anchor-side="top"]')].filter((menu2) => menu2.getClientRects().length > 0 && nativeRows(menu2).length === 3);
      if (candidates.length !== 1) {
        disposeRow();
        return;
      }
      const menu = candidates[0];
      if (row?.closest('[role="menu"]') === menu) return;
      disposeRow();
      const rows = nativeRows(menu);
      const first = rows[0];
      const last = rows.at(-1);
      if (!first || !last) return;
      row = first.cloneNode(true);
      row.removeAttribute("id");
      row.removeAttribute("aria-labelledby");
      row.removeAttribute("aria-describedby");
      row.removeAttribute("data-active");
      row.removeAttribute("data-dsh-automatic-focus");
      row.removeAttribute("aria-keyshortcuts");
      row.setAttribute(marker, "");
      row.setAttribute("aria-label", strings().restart);
      row.tabIndex = -1;
      const icon = row.querySelector("svg");
      const label = [...row.querySelectorAll("span")].find((element) => !element.children.length && element.textContent === first.textContent?.trim()) ?? [...row.querySelectorAll("span")].find((element) => !element.children.length && element.textContent?.trim());
      if (!icon || !label) {
        row = null;
        return;
      }
      icon.replaceWith(restartIcon());
      label.textContent = strings().restart;
      if (label.parentElement) {
        for (const sibling of [...label.parentElement.children]) {
          if (sibling !== label && !sibling.contains(row.querySelector("svg"))) sibling.remove();
        }
      }
      const activate = (event) => {
        if (!event.isTrusted) return;
        event.preventDefault();
        event.stopPropagation();
        trigger.click();
        requestAnimationFrame(() => makeDialog(trigger));
      };
      row.addEventListener("click", activate);
      row.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") activate(event);
      });
      const nativeWrapper = last.parentElement;
      if (nativeWrapper && nativeWrapper !== menu && nativeWrapper.childElementCount === 1) {
        const wrapper = nativeWrapper.cloneNode(false);
        wrapper.setAttribute(marker, "");
        wrapper.append(row);
        nativeWrapper.after(wrapper);
      } else last.after(row);
    };
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        reconcile();
      });
    };
    const observer = new MutationObserver((records) => {
      if (records.some((record) => record.type === "attributes" || [...record.addedNodes, ...record.removedNodes].some((node) => node instanceof Element && (node.matches(triggerSelector + ', [role="menu"]') || node.querySelector(triggerSelector + ', [role="menu"]'))))) queue();
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-expanded", "lang"] });
    void fetch(webEndpoint(endpoint), { cache: "no-store", credentials: "same-origin", signal: controller.signal }).then((response) => response.ok ? response.json() : null).then((value) => {
      const status = jsonRecord(value);
      available = status.supported === true;
      isDesktop = status.desktop === true;
      queue();
    }).catch(() => {
    });
    return () => {
      controller.abort();
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
      disposeRow();
      currentDialog?.remove();
      style.remove();
    };
  }
  var loader = window.__ModuleLoader__;
  loader?.load({ id: "dsh-universal-restart", factory(require2) {
    return { apply(ctx) {
      ctx.effect(mount, "dsh-universal-restart");
      registerGatewaySettings(ctx, require2);
    } };
  } });
})();

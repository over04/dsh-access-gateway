"use strict";
(() => {
  // src/client/gateway/paired-settings.ts
  var base = "/dsh-gateway/";
  function request(route, body) {
    const headers = { "X-DSH-Gateway-Origin": location.origin };
    return fetch(base + route, body === void 0 ? { headers, cache: "no-store" } : { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  }
  async function isPairedGateway() {
    const res = await request("context");
    return res.ok && !!(await res.json()).gateway;
  }
  function installGatewayManifest() {
    let disposed = false;
    const link = document.createElement("link");
    link.rel = "manifest";
    link.href = base + "manifest.webmanifest";
    void isPairedGateway().then((active) => {
      if (active && !disposed) document.head.append(link);
    }).catch(() => {
    });
    return () => {
      disposed = true;
      link.remove();
    };
  }
  function supportsNotification() {
    return location.protocol === "https:" && isSecureContext && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  }
  async function notificationEnabled() {
    if (!supportsNotification()) return false;
    const registration = await navigator.serviceWorker.getRegistration("/");
    return !!await registration?.pushManager.getSubscription();
  }
  async function toggleGatewayNotifications(enabled) {
    if (!supportsNotification()) throw new Error("notifications-unavailable");
    if (enabled) {
      const reply2 = await request("push-off", {});
      if (!reply2.ok) throw new Error("unsubscribe-failed");
      const registration2 = await navigator.serviceWorker.getRegistration("/");
      await (await registration2?.pushManager.getSubscription())?.unsubscribe();
      return;
    }
    const permission = await Notification.requestPermission();
    if (permission !== "granted") throw new Error("notification-permission");
    await navigator.serviceWorker.register(base + "worker.js", { scope: "/" });
    const registration = await navigator.serviceWorker.ready;
    const reply = await request("push-key");
    if (!reply.ok) throw new Error("push-key");
    const { key } = await reply.json();
    const raw = key.replace(/-/g, "+").replace(/_/g, "/");
    const keyBytes = Uint8Array.from(atob(raw + "=".repeat((4 - raw.length % 4) % 4)), (c) => c.charCodeAt(0));
    const sub = await registration.pushManager.getSubscription() ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes });
    if (!(await request("push", sub.toJSON())).ok) {
      await sub.unsubscribe().catch(() => {
      });
      throw new Error("subscription-failed");
    }
  }

  // src/shared/gateway-config.ts
  var gatewayPackage = "dsh-access-gateway";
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
      const ui = runtimeRequire("@deepseek-ai/dsh-client-ui-primitives");
      const { Button, Input, Switch, SettingsForm } = ui;
      const stack = { display: "grid", gap: "8px", minWidth: 0 };
      const row = { display: "flex", alignItems: "center", flexWrap: "wrap", gap: "8px", minWidth: 0 };
      const split = { ...row, justifyContent: "space-between" };
      const fill = { minWidth: 0, flex: "1 1 180px", display: "grid" };
      const heading = { margin: 0, fontSize: "14px", fontWeight: 600 };
      const subtle = { margin: 0, fontSize: "12px", color: "var(--dsw-alias-label-tertiary)" };
      const fitted = { flexShrink: 0, whiteSpace: "nowrap" };
      const textInput = (props) => h("div", { style: fill }, h(Input, props));
      const smallButton = (props, text) => h(Button, { size: "sm", style: fitted, ...props }, text);
      const field = (headingText, content, key) => h("section", { key, style: stack }, h("h4", { style: heading }, headingText), content);
      scope.effect(installGatewayManifest, "DSH gateway manifest");
      const Settings = ({ view }) => {
        const [settings, setSettings] = react.useState(null);
        const [pairedGateway, setPairedGateway] = react.useState(false);
        const [notifications, setNotifications] = react.useState(false);
        const portId = react.useId();
        const [savedPreferences, setSavedPreferences] = react.useState(null);
        const [failed, setFailed] = react.useState(false);
        const [allowedHosts, setAllowedHosts] = react.useState([]);
        const [address, setAddress] = react.useState("");
        const [feedback, setFeedback] = react.useState("");
        const [pending, setPending] = react.useState(false);
        const [issuing, setIssuing] = react.useState(false);
        const [invitation, setInvitation] = react.useState(null);
        const request2 = (body) => fetch(ownerSettingsUrl(), {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-DSH-Restart-Confirm": "1" },
          body: JSON.stringify(body)
        });
        const addAddress = () => {
          const next = address.trim();
          if (!next) return;
          setAllowedHosts((old) => old.includes(next) ? old : [...old, next]);
          setAddress("");
        };
        const invite = () => {
          setIssuing(true);
          setInvitation(null);
          setFeedback("");
          void request2({ action: "pair-code" }).then(async (r) => {
            if (!r.ok) throw new Error();
            setInvitation(await r.json());
          }).catch(() => setFeedback(label("\u65E0\u6CD5\u751F\u6210\u914D\u5BF9\u7801\u3002", "Could not generate a pairing code."))).finally(() => setIssuing(false));
        };
        const copy = (value) => {
          const copyFailed = () => setFeedback(label("\u590D\u5236\u5931\u8D25\uFF0C\u53EF\u624B\u52A8\u9009\u4E2D\u914D\u5BF9\u7801\u3002", "Copy failed. Select the pairing code manually."));
          if (!navigator.clipboard) {
            copyFailed();
            return;
          }
          void navigator.clipboard.writeText(value).then(() => setFeedback(label("\u5DF2\u590D\u5236", "Copied"))).catch(copyFailed);
        };
        const revoke = (deviceId) => {
          void request2({ action: "revoke", deviceId }).then(async (r) => {
            if (!r.ok) throw new Error();
            const reply = await r.json();
            setSettings((old) => old && { ...old, devices: reply.devices ?? [] });
          }).catch(() => setFeedback(label("\u672A\u80FD\u79FB\u9664\u8BBE\u5907", "Could not remove the device.")));
        };
        react.useEffect(() => {
          if (view !== "page") return;
          const controller = new AbortController();
          void isPairedGateway().catch(() => false).then(async (paired) => {
            if (controller.signal.aborted) return null;
            if (paired) {
              setPairedGateway(true);
              await notificationEnabled().then((value) => {
                if (!controller.signal.aborted) setNotifications(value);
              }).catch(() => {
              });
              return null;
            }
            return fetch(ownerSettingsUrl(), { cache: "no-store", signal: controller.signal });
          }).then(async (r) => {
            if (!r) return;
            if (!r.ok) throw new Error(String(r.status));
            const value = await r.json();
            setSettings(value);
            setSavedPreferences(value.preferences);
            setAllowedHosts(value.preferences.allowedHosts);
          }).catch(() => {
            if (!controller.signal.aborted) setFeedback(label("\u65E0\u6CD5\u8BFB\u53D6\u7F51\u5173\u8BBE\u7F6E", "Gateway settings are unavailable."));
          });
          return () => controller.abort();
        }, [view]);
        if (view === "summary") return h("span", null, label("\u5171\u4EAB DSH \u7F51\u9875\u5E76\u7BA1\u7406\u8BBF\u95EE\u8303\u56F4\u3002", "Share your DSH web entry and manage access."));
        if (pairedGateway) return h(
          "div",
          { "data-dsh-access-gateway-settings": "", style: stack },
          field(label("\u4EFB\u52A1\u5B8C\u6210\u901A\u77E5", "Task completion notifications"), h(
            "div",
            { style: row },
            supportsNotification() ? smallButton({
              variant: "outline",
              disabled: pending,
              onClick: () => {
                setPending(true);
                setFeedback("");
                void toggleGatewayNotifications(notifications).then(() => setNotifications(!notifications)).catch(() => setFeedback(label("\u672A\u80FD\u66F4\u6539\u901A\u77E5\u8BBE\u7F6E\u3002", "Could not update notifications."))).finally(() => setPending(false));
              }
            }, notifications ? label("\u5173\u95ED\u901A\u77E5", "Disable notifications") : label("\u5F00\u542F\u901A\u77E5", "Enable notifications")) : h("p", { style: subtle }, label("\u6B64\u8BBF\u95EE\u65B9\u5F0F\u4E0D\u652F\u6301\u7F51\u9875\u901A\u77E5\u3002", "Web notifications are unavailable here."))
          )),
          feedback ? h("p", { role: "status" }, feedback) : null
        );
        const save = () => {
          if (!settings || pending) return;
          setPending(true);
          setFeedback("");
          setFailed(false);
          const addresses = [...new Set([...allowedHosts, address.trim()].filter(Boolean))];
          const values = { ...settings.preferences, allowedHosts: addresses };
          void fetch(ownerSettingsUrl(), {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-DSH-Restart-Confirm": "1" },
            body: JSON.stringify({ revision: settings.revision, preferences: values })
          }).then(async (r) => {
            if (!r.ok) {
              const body = await r.json().catch(() => ({}));
              const feedback2 = body.error === "invalid-host" ? label("\u8BF7\u8F93\u5165\u6709\u6548\u7684\u57DF\u540D\u6216 IP\u3002", "Enter a valid domain or IP.") : body.error === "settings-conflict" ? label("\u8BBE\u7F6E\u5DF2\u5728\u5176\u4ED6\u9875\u9762\u4FEE\u6539\u3002\u91CD\u65B0\u6253\u5F00\u6B64\u9875\u518D\u4FDD\u5B58\u3002", "Settings changed elsewhere. Reopen this page before saving.") : label("\u672A\u80FD\u4FDD\u5B58\uFF0C\u8BF7\u68C0\u67E5\u5171\u4EAB\u5730\u5740\u548C\u7AEF\u53E3\u3002", "Could not save. Check the sharing addresses and port.");
              throw new Error(feedback2);
            }
            const updated = await r.json();
            setSettings(updated);
            setSavedPreferences(updated.preferences);
            setAllowedHosts(updated.preferences.allowedHosts);
            setAddress("");
            if (!updated.preferences.sharing) setInvitation(null);
            setFeedback(label("\u5DF2\u4FDD\u5B58", "Saved"));
          }).catch((error) => {
            setFailed(true);
            setFeedback(String(error?.message ?? error));
          }).finally(() => setPending(false));
        };
        const pref = (change) => setSettings((old) => old ? { ...old, preferences: { ...old.preferences, ...change } } : old);
        const sharingLabel = label("\u5F00\u542F\u5171\u4EAB", "Enable sharing");
        const portLabel = label("\u76D1\u542C\u7AEF\u53E3", "Listening port");
        const invalidPort = !!settings && (!Number.isInteger(settings.preferences.port) || settings.preferences.port < 1024 || settings.preferences.port > 65535);
        const dirty = !!settings && !!savedPreferences && (settings.preferences.sharing !== savedPreferences.sharing || settings.preferences.port !== savedPreferences.port || JSON.stringify(allowedHosts) !== JSON.stringify(savedPreferences.allowedHosts) || address.trim() !== "");
        const status = feedback ? h("p", { role: "status", style: failed ? { ...subtle, color: "var(--dsw-alias-label-error)" } : subtle }, feedback) : null;
        const controls = settings ? h(
          "div",
          { style: { ...stack, gap: "16px" } },
          h(
            "div",
            { style: split },
            h("span", { style: heading }, sharingLabel),
            h(Switch, {
              checked: settings.preferences.sharing,
              label: sharingLabel,
              disabled: pending,
              onChange: (sharing) => pref({ sharing })
            })
          ),
          h(
            "div",
            { style: stack },
            h("label", { htmlFor: portId, style: heading }, portLabel),
            h("div", { style: { maxWidth: "160px", display: "grid" } }, h(Input, {
              id: portId,
              type: "number",
              min: 1024,
              max: 65535,
              inputMode: "numeric",
              required: true,
              "aria-invalid": invalidPort,
              value: Number.isFinite(settings.preferences.port) ? settings.preferences.port : "",
              disabled: pending,
              onChange: (e) => pref({ port: e.currentTarget.valueAsNumber })
            }))
          ),
          field(label("\u5141\u8BB8\u8BBF\u95EE\u7684\u4E3B\u673A", "Allowed hosts"), h(
            "div",
            { style: stack },
            ...allowedHosts.map((host) => h(
              "div",
              { key: host, style: split },
              h("span", { style: { flex: "1 1 120px", minWidth: 0, overflowWrap: "anywhere" } }, host),
              h(
                "div",
                { style: row },
                smallButton({
                  variant: "toolbar",
                  onClick: () => setAllowedHosts((old) => old.filter((x) => x !== host)),
                  disabled: pending,
                  icon: h(ui.IconTrashOutlineRegular, { size: 14 }),
                  "aria-label": label("\u79FB\u9664 ", "Remove ") + host,
                  title: label("\u79FB\u9664", "Remove")
                })
              )
            )),
            h(
              "div",
              { style: row },
              textInput({
                type: "text",
                spellCheck: false,
                value: address,
                placeholder: "dsh.example.com",
                autoComplete: "off",
                autoCapitalize: "none",
                disabled: pending,
                "aria-label": label("\u57DF\u540D\u6216 IP", "Domain or IP"),
                onChange: (e) => setAddress(e.currentTarget.value),
                onKeyDown: (e) => {
                  if (e.key === "Enter" && !e.isComposing) {
                    e.preventDefault();
                    addAddress();
                  }
                }
              }),
              smallButton({
                variant: "outline",
                onClick: addAddress,
                disabled: pending || !address.trim(),
                icon: h(ui.IconPlusOutlineRegular, { size: 14 })
              }, label("\u6DFB\u52A0", "Add"))
            ),
            h("p", { style: subtle }, label("\u586B\u5199\u6D4F\u89C8\u5668\u8BBF\u95EE\u65F6\u4F7F\u7528\u7684\u57DF\u540D\u6216 IP\u3002", "Enter the domain or IP used by the browser."))
          )),
          savedPreferences?.sharing ? field(label("\u8BBE\u5907\u914D\u5BF9", "Device pairing"), h(
            "div",
            { style: stack },
            h("div", { style: row }, smallButton(
              { variant: "outline", onClick: invite, disabled: issuing || pending, "data-dsh-gateway-issue-code": "" },
              label("\u751F\u6210\u914D\u5BF9\u7801", "Generate pairing code")
            )),
            invitation ? h(
              "div",
              { style: stack },
              textInput({
                value: invitation.code,
                readOnly: true,
                "aria-label": label("\u914D\u5BF9\u7801", "Pairing code"),
                onFocus: (e) => e.currentTarget.select()
              }),
              h(
                "div",
                { style: row },
                smallButton({ variant: "outline", onClick: () => copy(invitation.code) }, label("\u590D\u5236\u914D\u5BF9\u7801", "Copy pairing code"))
              ),
              h("p", { style: subtle }, label("\u53EF\u5728\u4EFB\u4E00\u5141\u8BB8\u7684\u8BBF\u95EE\u5730\u5740\u4F7F\u7528\u30025 \u5206\u949F\u5185\u6709\u6548\uFF0C\u4EC5\u53EF\u4F7F\u7528\u4E00\u6B21\u3002", "Works on any allowed address. Expires after 5 minutes or one use."))
            ) : null
          )) : null,
          settings.devices?.length ? field(label("\u5DF2\u914D\u5BF9\u8BBE\u5907", "Paired devices"), h(
            "div",
            { style: stack },
            ...settings.devices.map((device) => h(
              "div",
              { key: device.id, style: split },
              h(
                "span",
                { style: { minWidth: 0, flex: "1 1 120px", overflowWrap: "anywhere" } },
                device.name + (device.session ? " \xB7 " + device.session.title : "")
              ),
              smallButton({ variant: "outline", onClick: () => revoke(device.id) }, label("\u64A4\u9500\u914D\u5BF9", "Revoke pairing"))
            ))
          )) : null,
          status
        ) : null;
        const saveText = label("\u4FDD\u5B58", "Save"), savingText = label("\u6B63\u5728\u4FDD\u5B58\u2026", "Saving\u2026");
        return h(
          "div",
          { "data-dsh-access-gateway-settings": "" },
          settings && SettingsForm ? h(SettingsForm, {
            labels: { save: saveText, saving: savingText },
            state: { available: true, writable: true, dirty, invalid: invalidPort, saving: pending, failed: false },
            onSave: save,
            onDiscard: () => {
            }
          }, controls) : settings ? h(
            "div",
            { style: { ...stack, gap: "16px" } },
            controls,
            h("div", null, h(
              Button,
              { variant: "primary", onClick: save, disabled: !dirty || invalidPort || pending },
              pending ? savingText : saveText
            ))
          ) : status
        );
      };
      slots.inject("plugins.bundle.config", () => slots.register(
        { name: "plugins.bundle.config", key: gatewayPackage },
        Settings
      ));
      scope.effect(() => {
        const dom = runtimeRequire("react-dom/client");
        let current = null;
        let root;
        let target = null;
        let frame = 0;
        function clear() {
          root?.unmount();
          root = void 0;
          current?.remove();
          current = null;
        }
        function mount2() {
          frame = 0;
          const anchors = [...document.querySelectorAll("button[data-sidebar-opener], button[data-sidebar-toggle]")];
          const match = anchors.find((el) => el.getClientRects().length > 0) ?? null;
          if (target === match && current?.isConnected) return;
          clear();
          target = match;
          if (!match) return;
          current = document.createElement("span");
          current.style.display = "inline-flex";
          match.after(current);
          root = dom.createRoot(current);
          root.render(h(Button, {
            variant: "toolbar",
            size: "sm",
            "data-dsh-access-gateway-shortcut": "",
            "aria-label": label(gatewayTitle, "DSH Access Gateway"),
            title: label(gatewayTitle, "DSH Access Gateway"),
            icon: h(ui.IconShareOutlineRegular, { size: 16 }),
            onClick: (event) => {
              if (event.nativeEvent.isTrusted) scope.get?.("pluginNavigation")?.openBundle(gatewayPackage);
            }
          }));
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
          clear();
        };
      }, "gateway settings shortcut");
    });
  }

  // src/client/index.ts
  var endpoint = "/api/dsh-access-gateway";
  function webEndpoint(path) {
    const target = new URL(path.slice(1), document.baseURI);
    return target.origin === location.origin ? target.pathname : path;
  }
  var marker = "data-dsh-access-gateway";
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
      title.id = "dsh-access-gateway-title";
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
          const res = await fetch(isDesktop ? endpoint : webEndpoint(endpoint), {
            method: "POST",
            headers,
            credentials: "same-origin",
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6500)])
          });
          const { instance } = jsonRecord(await res.json());
          if (res.status !== 202 || typeof instance !== "string") throw new Error("Restart request was not accepted");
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
  loader?.load({ id: "dsh-access-gateway", factory(require2) {
    return { apply(ctx) {
      ctx.effect(mount, "dsh-access-gateway");
      registerGatewaySettings(ctx, require2);
    } };
  } });
})();

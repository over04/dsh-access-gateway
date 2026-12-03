"use strict";
(() => {
  // src/mobile/app.ts
  var form = document.querySelector("#pair");
  var note = document.querySelector("#notice");
  var fragment = new URLSearchParams(location.hash.slice(1)).get("invite");
  if (fragment !== null) {
    ;
    form.elements.namedItem("invite").value = fragment;
    history.replaceState(null, "", location.pathname + location.search);
  }
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const fields = new FormData(form);
    const button = form.querySelector("button");
    button.disabled = true;
    note.textContent = "";
    try {
      const reply = await fetch("./pair", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-DSH-Gateway-Origin": location.origin },
        body: JSON.stringify({ invitation: String(fields.get("invite") ?? "").trim(), name: fields.get("name") })
      });
      if (!reply.ok) {
        const { error } = await reply.json();
        note.textContent = error === "invalid-invitation" ? "\u914D\u5BF9\u7801\u65E0\u6548\u3001\u5DF2\u8FC7\u671F\u6216\u5DF2\u4F7F\u7528\u3002" : error === "address-not-allowed" ? "\u6B64\u4E3B\u673A\u4E0D\u5728\u5141\u8BB8\u5217\u8868\u3002" : "\u914D\u5BF9\u5931\u8D25\uFF0C\u8BF7\u91CD\u8BD5\u3002";
        return;
      }
      location.replace("/");
    } catch {
      note.textContent = "\u8FDE\u63A5\u5931\u8D25\uFF0C\u8BF7\u91CD\u8BD5\u3002";
    } finally {
      button.disabled = false;
    }
  });
})();

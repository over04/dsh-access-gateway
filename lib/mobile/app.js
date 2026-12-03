"use strict";
(() => {
  // src/mobile/app.ts
  var form = document.querySelector("#pair");
  var fragment = new URLSearchParams(location.hash.slice(1)).get("invite");
  if (fragment !== null) {
    ;
    form.elements.namedItem("invite").value = fragment;
    history.replaceState(null, "", location.pathname + location.search);
  }
})();

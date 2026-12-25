import "./styles.css";
import { mountApp } from "./ui/app";

const root = document.getElementById("app");
if (!root) throw new Error("Falta el nodo #app");
mountApp(root);

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {
      /* el registro falla en file:// o en algunos previews; la app sigue usable */
    });
  });
}

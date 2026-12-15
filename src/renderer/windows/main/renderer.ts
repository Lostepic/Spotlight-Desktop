/**
 * This file will automatically be loaded by webpack and run in the "renderer" context.
 * To learn more about the differences between the "main" and the "renderer" context in
 * Electron, visit:
 *
 * https://electronjs.org/docs/latest/tutorial/process-model
 *
 * By default, Node.js integration in this file is disabled. When enabling Node.js integration
 * in a renderer process, please be aware of potential security implications. You can read
 * more about security risks here:
 *
 * https://electronjs.org/docs/tutorial/security
 *
 * To enable Node.js integration in this file, open up `main.js` and enable the `nodeIntegration`
 * flag:
 *
 * ```
 *  // Create the browser window.
 *  mainWindow = new BrowserWindow({
 *    width: 800,
 *    height: 600,
 *    webPreferences: {
 *      nodeIntegration: true
 *    }
 *  });
 * ```
 */

import "material-symbols/outlined.css";
import "~assets/app.css";

import { createApp } from "vue";
import App from "./Index.vue";

// The icon font is a local file: wait for it (at most 1.5 s) so icon names never show as text.
const root = document.documentElement;
root.classList.add("icons-pending");
const iconsReady = () => root.classList.remove("icons-pending");
const iconTimer = setTimeout(iconsReady, 1500);
void document.fonts
  .load('24px "Material Symbols Outlined"')
  .catch((): void => undefined)
  .finally(() => {
    clearTimeout(iconTimer);
    iconsReady();
  });

const app = createApp(App);
app.mount("#app");

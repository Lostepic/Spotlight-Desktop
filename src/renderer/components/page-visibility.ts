import { ref } from "vue";

// Whether the window is hidden (minimized, behind a locked screen, sent to the tray). Timers that only drive visuals
// (the progress clock, the sleep countdown, the ambient clock) stop while hidden and catch up when it shows again.
// CSS animations are paused through html.page-hidden (see app.css).

export const pageHidden = ref(typeof document !== "undefined" ? document.hidden : false);

if (typeof document !== "undefined") {
  const apply = () => {
    pageHidden.value = document.hidden;
    document.documentElement.classList.toggle("page-hidden", document.hidden);
  };
  document.addEventListener("visibilitychange", apply);
  apply();
}

import { MESSAGE } from "../shared/constants.js";
import { formatDuration } from "../shared/cooldown.js";

const state = document.querySelector(".state");
const stateTitle = document.querySelector("#state-title");
const pauseRemaining = document.querySelector("#pause-remaining");
const domainCount = document.querySelector("#domain-count");
const setCount = document.querySelector("#set-count");
const editRules = document.querySelector("#edit-rules");

const response = await chrome.runtime.sendMessage({ type: MESSAGE.getRuntimeStatus });
if (response.ok) {
  domainCount.textContent = String(response.totalDomainCount).padStart(3, "0");
  setCount.textContent = String(response.categoryCount).padStart(2, "0");

  if (!response.settings.blockingEnabled) {
    state.classList.add("state--inactive");
    stateTitle.textContent = "Inactive";
    pauseRemaining.textContent = "Blocking switched off";
  } else if (response.pauseUntilMs) {
    state.classList.add("state--paused");
    stateTitle.textContent = "Paused";
    const updateRemaining = () => {
      const remainingMs = Math.max(0, response.pauseUntilMs - Date.now());
      pauseRemaining.textContent = `${formatDuration(remainingMs)} remaining`;
      if (remainingMs === 0) {
        window.close();
      }
    };
    updateRemaining();
    window.setInterval(updateRemaining, 500);
  } else {
    stateTitle.textContent = "Active";
    pauseRemaining.textContent = "Rules enforced";
  }
}

editRules.addEventListener("click", () => {
  void chrome.runtime.openOptionsPage();
  window.close();
});

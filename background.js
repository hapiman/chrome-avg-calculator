chrome.action.onClicked.addListener(async (tab) => {
  // Inject content script on demand (works even without content_scripts in manifest)
  await chrome.scripting.insertCSS({
    target: { tabId: tab.id },
    files: ["content/selector.css"],
  });
  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    files: ["content/selector.js"],
  });
  // Trigger selection
  chrome.tabs.sendMessage(tab.id, { action: "start-selection" });
});

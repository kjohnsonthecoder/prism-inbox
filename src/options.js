const $ = (id) => document.getElementById(id);

function send(msg) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(msg, (res) => {
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      res?.ok ? resolve(res.data) : reject(new Error(res?.error || 'No response'));
    });
  });
}

send({ type: 'setup' }).then(({ clientId, redirectUri }) => {
  $('cid').value = clientId || '';
  $('uri').textContent = redirectUri;
});

$('copy').onclick = () => {
  navigator.clipboard?.writeText($('uri').textContent);
  $('copy').textContent = 'Copied';
};

$('save').onclick = async () => {
  try {
    await send({ type: 'setClientId', clientId: $('cid').value });
    $('status').textContent = 'Saved. Open or refresh Gmail and click ⟳ next to Aliases.';
  } catch (e) {
    $('status').textContent = e.message;
  }
};

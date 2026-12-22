(() => {
  const asks = [...document.querySelectorAll('.ask[data-key]')];
  if (!asks.length) return;
  const bar = document.createElement('div');
  bar.className = 'answer';
  bar.innerHTML = '<output></output><span></span><button type="button">Copy</button>';
  document.body.append(bar);
  const [line, count, copy] = bar.children;
  const note = document.querySelector('.answer-note');
  const picked = (ask) => ask.querySelector('.option[aria-pressed="true"]')?.dataset.value;
  const render = () => {
    const parts = asks.filter(picked).map((a) => `${a.dataset.key}: ${picked(a)}`);
    const text = note?.value.trim().replace(/\s+/g, ' ');
    if (text) parts.push(`note: ${text}`);
    line.textContent = `Decisions: ${parts.join('; ') || 'pick an option'}`;
    count.textContent = `${asks.filter(picked).length}/${asks.length} answered`;
  };
  for (const ask of asks) {
    for (const option of ask.querySelectorAll('.option')) {
      option.setAttribute('aria-pressed', 'false');
      option.querySelector('b')?.setAttribute('data-letter', option.dataset.value);
      option.addEventListener('click', () => {
        const on = option.getAttribute('aria-pressed') !== 'true';
        for (const other of ask.querySelectorAll('.option'))
          other.setAttribute('aria-pressed', 'false');
        option.setAttribute('aria-pressed', String(on));
        render();
      });
    }
  }
  note?.addEventListener('input', render);
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(line.textContent);
    } catch {
      const range = document.createRange();
      range.selectNodeContents(line);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      document.execCommand('copy');
    }
    copy.textContent = 'Copied';
    setTimeout(() => {
      copy.textContent = 'Copy';
    }, 1500);
  });
  render();
})();

// Klavye kısayol yardım panelini yönetir. `?` veya `H` ile açılır.

const SHORTCUTS: Array<{ key: string; desc: string }> = [
  { key: "Sürükle", desc: "Sahneyi döndür" },
  { key: "Sağ tık + sürükle", desc: "Kaydır (pan)" },
  { key: "Tekerlek", desc: "Yakınlaştır / uzaklaştır" },
  { key: "Tık", desc: "Bilgi göster + odakla" },
  { key: "Çift tık", desc: "Hedefe uçuşla yaklaş" },
  { key: "F", desc: "WASD uçuş modunu aç/kapat" },
  { key: "T", desc: "Sinematik tur başlat/durdur" },
  { key: "WASD", desc: "Uçuş modunda hareket" },
  { key: "Space / Ctrl", desc: "Uçuşta yukarı / aşağı" },
  { key: "Shift", desc: "Uçuşta hız artırıcı" },
  { key: "Esc", desc: "Modali kapat / odaktan çık / turu durdur" },
  { key: "/", desc: "Arama kutusuna odaklan" },
  { key: "Ctrl+F", desc: "Kod görüntüsünde ara (modal açıkken)" },
  { key: "?", desc: "Bu yardımı aç/kapat" },
];

export function installShortcuts(opts: {
  searchEl: HTMLInputElement;
  codeModal: HTMLElement;
  isCodeOpen: () => boolean;
}) {
  const overlay = document.createElement("div");
  overlay.id = "shortcut-overlay";
  overlay.innerHTML = `
    <div class="sc-box panel">
      <header>
        <h3>⌨ Klavye Kısayolları</h3>
        <button class="close" aria-label="Kapat">×</button>
      </header>
      <div class="sc-list">
        ${SHORTCUTS.map(s => `<div class="sc-row"><kbd>${s.key}</kbd><span>${s.desc}</span></div>`).join("")}
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  const close = () => overlay.classList.remove("visible");
  overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });
  overlay.querySelector(".close")?.addEventListener("click", close);

  window.addEventListener("keydown", (e) => {
    const inField = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
    if (e.key === "?" && !inField) {
      overlay.classList.toggle("visible");
      e.preventDefault();
    } else if (e.key.toLowerCase() === "h" && !inField && !e.ctrlKey && !e.metaKey) {
      overlay.classList.toggle("visible");
    } else if (e.key === "Escape" && overlay.classList.contains("visible")) {
      close();
    } else if (e.key === "/" && !inField) {
      e.preventDefault();
      opts.searchEl.focus();
      opts.searchEl.select();
    }
  });
}

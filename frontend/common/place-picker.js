// Ô nhập địa chỉ có gợi ý, dùng chung cho trang Distance và Giao nhiều điểm.
// Cùng luồng với trang Autocomplete (xem autocomplete/autocomplete.js có giải thích từng bước):
//   gõ -> chờ 300 ms -> GET /places/autocomplete?q=&session=
//      -> chọn -> GET /places/detail?place_id=&session=  (gửi lại ĐÚNG session đó)
//      -> có toạ độ -> gọi onSelect({ lat, lng, formatted_address, place_id })
//
// HTML cần có trong `root`:  <input>  <ul class="suggestions" hidden>  <p class="picked">

import { deliveryApi, newSessionToken } from './api.js';

const DEBOUNCE_MS = 300;

export function createPlacePicker(root, { onSelect, onClear } = {}) {
  const input = root.querySelector('input');
  const list = root.querySelector('.suggestions');
  const picked = root.querySelector('.picked');

  let session = newSessionToken();
  let timer = null;
  let latestQuery = 0; // chỉ hiện kết quả của lần gõ mới nhất
  let suggestions = [];
  let active = -1;

  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');

  input.addEventListener('input', () => {
    clearTimeout(timer);
    onClear?.();
    picked.textContent = '';
    const q = input.value.trim();
    if (q.length < 2) {
      hide();
      return;
    }
    timer = setTimeout(() => suggest(q), DEBOUNCE_MS);
  });

  input.addEventListener('keydown', (event) => {
    if (list.hidden || !suggestions.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      highlight((active + step + suggestions.length) % suggestions.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(suggestions[Math.max(active, 0)]);
    } else if (event.key === 'Escape') {
      hide();
    }
  });

  input.addEventListener('blur', () => setTimeout(hide, 150));

  async function suggest(q) {
    const queryId = ++latestQuery;
    try {
      const result = await deliveryApi.get('/places/autocomplete', { q, session });
      if (queryId !== latestQuery) return; // người dùng đã gõ tiếp, bỏ kết quả cũ
      render(result);
    } catch (error) {
      if (queryId === latestQuery) showMessage(error.message);
    }
  }

  function render(items) {
    suggestions = items;
    active = -1;
    list.replaceChildren();
    if (!items.length) {
      showMessage('Không có gợi ý nào.');
      return;
    }
    items.forEach((item, index) => {
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.textContent = item.description;
      li.addEventListener('mousedown', (event) => {
        event.preventDefault(); // giữ focus ở input, không kích hoạt blur
        choose(suggestions[index]);
      });
      list.append(li);
    });
    show();
  }

  async function choose(item) {
    hide();
    input.value = item.description;
    picked.textContent = 'Đang lấy toạ độ...';
    try {
      const place = await deliveryApi.get('/places/detail', { place_id: item.place_id, session });
      picked.textContent = `${place.lat.toFixed(5)}, ${place.lng.toFixed(5)}`;
      onSelect?.(place);
    } catch (error) {
      picked.textContent = error.message;
    } finally {
      // Phiên đã chốt bằng Place Detail; lần gõ sau là một phiên tính tiền mới
      session = newSessionToken();
    }
  }

  function highlight(index) {
    active = index;
    [...list.children].forEach((li, i) => li.classList.toggle('is-active', i === index));
  }

  function showMessage(text) {
    suggestions = [];
    const li = document.createElement('li');
    li.className = 'suggestion-note';
    li.textContent = text;
    list.replaceChildren(li);
    show();
  }

  function show() {
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  }

  function hide() {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
  }

  return {
    clear() {
      clearTimeout(timer);
      latestQuery++; // bỏ gợi ý đang chờ
      input.value = '';
      picked.textContent = '';
      hide();
    },
    // Điền sẵn một điểm không qua Autocomplete (bấm bản đồ, dữ liệu mẫu). Không gọi onSelect:
    // trang gọi hàm này là trang đã biết toạ độ.
    fill(text, lat, lng) {
      clearTimeout(timer);
      latestQuery++;
      input.value = text;
      picked.textContent = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
      hide();
    },
  };
}

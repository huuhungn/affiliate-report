export async function copyText(text: string, restoreFocus: HTMLElement) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // navigator.clipboard chỉ có trong secure context; mở app qua địa chỉ LAN (http) thì phải dùng cách cũ.
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    // iOS chỉ chọn được chữ trong ô nằm trong khung nhìn, cỡ chữ từ 12pt (nhỏ hơn thì Safari phóng to trang).
    Object.assign(area.style, { position: "fixed", top: "0", left: "0", opacity: "0", fontSize: "12pt" });
    document.body.append(area);
    area.select();
    area.setSelectionRange(0, text.length);
    try {
      return document.execCommand("copy");
    } catch {
      return false;
    } finally {
      area.remove();
      restoreFocus.focus();
    }
  }
}

import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { Capacitor } from "@capacitor/core";

type ShareTextFileOptions = {
  filename: string;
  mimeType: string;
  text: string;
  title?: string;
};

function downloadTextFile({ filename, mimeType, text }: ShareTextFileOptions) {
  const blob = new Blob([text], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function toBase64(text: string) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary);
}

export async function shareOrDownloadTextFile(options: ShareTextFileOptions) {
  if (!Capacitor.isNativePlatform()) {
    downloadTextFile(options);
    return;
  }

  try {
    const result = await Filesystem.writeFile({
      path: options.filename,
      data: toBase64(options.text),
      directory: Directory.Cache,
      recursive: true,
    });

    await Share.share({
      title: options.title || options.filename,
      text: options.title || options.filename,
      url: result.uri,
      dialogTitle: options.title || "Dosyayı paylaş",
    });
  } catch {
    downloadTextFile(options);
  }
}

/** Ikili dosya (or. .xlsx): web/Electron'da indirir, Android/iOS'ta paylasim ekranini acar. */
export async function shareOrDownloadBinaryFile({ filename, mimeType, data }: { filename: string; mimeType: string; data: ArrayBuffer }) {
  if (!Capacitor.isNativePlatform()) {
    const url = URL.createObjectURL(new Blob([data], { type: mimeType }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    return;
  }

  const bytes = new Uint8Array(data);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const result = await Filesystem.writeFile({ path: filename, data: btoa(binary), directory: Directory.Cache, recursive: true });
  try {
    await Share.share({ title: filename, url: result.uri, dialogTitle: "Dosyayı kaydet veya paylaş" });
  } catch (error) {
    // Kullanicinin paylasim ekranini kapatmasi hata degildir.
    if (!/cancel/i.test(String((error as { message?: string })?.message))) throw error;
  }
}

import { useEffect, useState } from 'react';

/** Renders an otpauth:// URI as a QR image, with the raw secret as a text fallback. */
export default function QrCode({ uri }: { uri: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const secret = new URLSearchParams(uri.split('?')[1] ?? '').get('secret') ?? '';
  useEffect(() => {
    let alive = true;
    import('qrcode')
      .then((m) => m.toDataURL(uri, { margin: 1, width: 208 }))
      .then((url) => alive && setSrc(url))
      .catch(() => alive && setSrc(null));
    return () => {
      alive = false;
    };
  }, [uri]);
  return (
    <div className="qr">
      {src ? <img src={src} width={208} height={208} alt="QR code for your authenticator app" /> : null}
      {secret ? (
        <p>
          Can't scan? Enter this key manually: <code className="qr-secret">{secret}</code>
        </p>
      ) : null}
    </div>
  );
}

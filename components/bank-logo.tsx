/** A logo's address is shown only when it's https, as Akahu serves them. */
export function usableLogo(url: string | null | undefined): string | null {
  return url && url.startsWith("https://") ? url : null
}

/**
 * A bank's logo, filling the round face it sits in. Decorative: the account's name is
 * always shown beside it. No referrer goes with the request.
 */
export function BankLogo({ src }: { src: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a small remote logo; no need to optimise it
    <img
      src={src}
      alt=""
      aria-hidden
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      className="size-full rounded-full object-cover"
    />
  )
}

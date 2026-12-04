import { useEffect, useRef } from "react";
import { useInView, useMotionValue, useReducedMotion, useSpring } from "motion/react"

import { cn } from "@/lib/utils"

// Magic UI NumberTicker; uyarlama: tr-TR biçimi, azaltılmış harekette animasyonsuz
export function NumberTicker({
  value,
  startValue = 0,
  direction = "up",
  delay = 0,
  className,
  decimalPlaces = 0,
  locale = "tr-TR",
  ...props
}) {
  const ref = useRef(null)
  const reduce = useReducedMotion()
  const motionValue = useMotionValue(direction === "down" ? value : startValue)
  const springValue = useSpring(motionValue, {
    damping: 26, // Magic UI varsayılanı 60: ~5 sn'de oturuyordu, ölçüm panelinde eski değer uzun kalıyordu
    stiffness: 100,
  })
  const isInView = useInView(ref, { once: true, margin: "0px" })
  const fmt = (n) => Intl.NumberFormat(locale, {
    minimumFractionDigits: decimalPlaces,
    maximumFractionDigits: decimalPlaces,
  }).format(Number(n.toFixed(decimalPlaces)))

  useEffect(() => {
    if (reduce) {
      if (ref.current) ref.current.textContent = fmt(value)
      return
    }
    let timer = null

    if (isInView) {
      timer = setTimeout(() => {
        motionValue.set(direction === "down" ? startValue : value)
      }, delay * 1000)
    }

    return () => {
      if (timer !== null) {
        clearTimeout(timer)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [motionValue, isInView, delay, value, direction, startValue, reduce])

  useEffect(
    () =>
      springValue.on("change", (latest) => {
        if (ref.current && !reduce) ref.current.textContent = fmt(latest)
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [springValue, decimalPlaces, locale, reduce]
  )

  return (
    <span
      ref={ref}
      className={cn(
        "inline-block tracking-wider text-black tabular-nums dark:text-white",
        className
      )}
      {...props}
    >
      {fmt(reduce ? value : startValue)}
    </span>
  )
}

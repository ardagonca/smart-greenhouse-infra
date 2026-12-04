// Magic UI BorderBeam; uyarlama: offset-path + maske her karede yeniden çizim istiyordu (Monitoring'de ~%26 ana iş parçacığı).
// Şimdi sabit maskeli çerçevenin içinde dönen konik gradyan: yalnız transform animasyonu, ekran kartında çalışır.
// Anahtar kareler: index.css içindeki @keyframes border-beam. API aynı; size ışığın yay uzunluğunu belirler.
export const BorderBeam = ({
  size = 50,
  delay = 0,
  duration = 6,
  colorFrom = "#ffaa40",
  colorTo = "#9c40ff",
  reverse = false,
  borderWidth = 1
}) => {
  const arc = Math.min(120, Math.max(20, size / 3)) // derece
  const mask = "linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)"
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
      style={{ padding: borderWidth, mask, WebkitMask: mask, maskComposite: "exclude", WebkitMaskComposite: "xor" }}
    >
      <div
        className="absolute top-1/2 left-1/2 aspect-square w-[200%]"
        style={{
          background: `conic-gradient(from 0deg, transparent 0deg ${360 - arc}deg, ${colorTo} ${360 - arc / 2}deg, ${colorFrom} 360deg)`,
          animation: `border-beam ${duration}s linear ${-delay}s infinite${reverse ? " reverse" : ""}`,
        }}
      />
    </div>
  );
}

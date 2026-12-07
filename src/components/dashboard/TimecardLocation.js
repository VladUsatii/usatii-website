import css from "./TimecardCalendar.module.css";

export default function TimecardLocation({ location, label, detail }) {
  const point = location && [location.latitude, location.longitude].every(value => value != null && Number.isFinite(Number(value)))
    ? [Number(location.latitude), Number(location.longitude)].join(",") : null;
  const accuracy = location?.accuracyMeters ?? location?.accuracy_meters;
  return <section className={css.location} aria-label={label}>
    {point && <iframe title={label} loading="lazy" referrerPolicy="no-referrer"
      src={`https://maps.google.com/maps?q=${point}&z=16&output=embed`}/>}
    <div><strong>{label}</strong>{point && <a href={`https://maps.google.com/?q=${point}`} target="_blank" rel="noreferrer">Open map</a>}</div>
    <p>{detail}{point && accuracy != null && ` · Accuracy ±${Math.round(accuracy)} m`}</p>
  </section>;
}

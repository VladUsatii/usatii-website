import Image from "next/image";
import styles from "./AdpTimePanel.module.css";

export default function TimeSourceBadge({ source = "usatii" }) {
  const adp = source === "adp";
  return <span className={styles.sourceBadge} title={adp ? "Recorded in ADP" : "Recorded in USATII"} role="img" aria-label={adp ? "ADP source" : "USATII source"}>
    {adp ? <Image src="/images/brand/adp-logo.svg" width={24} height={14} alt="" unoptimized/> : <Image src="/templates/usatii-agreement/logo.png" width={64} height={19} alt="" className={styles.nativeLogo}/>}
  </span>;
}

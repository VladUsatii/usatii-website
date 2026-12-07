import Image from "next/image";
import styles from "./AdpTimePanel.module.css";

export default function TimeSourceBadge({ source = "rebuildit" }) {
  const adp = source === "adp";
  return <span className={styles.sourceBadge} title={adp ? "Recorded in ADP" : "Recorded in Rebuild It"} role="img" aria-label={adp ? "ADP source" : "Rebuild It source"}>
    {adp ? <Image src="/images/brand/adp-logo.svg" width={24} height={14} alt="" unoptimized/> : <Image src="/RebuilditLogo_Wordless.png" width={24} height={24} alt="" className={styles.nativeLogo}/>}
  </span>;
}

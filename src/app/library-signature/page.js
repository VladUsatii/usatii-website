import SigningPage from "./signing-page";

export const metadata = {
  title: "Sign a document | REBUILDIT",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function Page() {
  return <SigningPage />;
}

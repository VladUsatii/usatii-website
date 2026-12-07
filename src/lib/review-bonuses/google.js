const resource = /^accounts\/\d+\/locations\/\d+\/reviews\/[A-Za-z0-9_-]+$/;
export async function fetchBusinessReview(name) {
  if (!resource.test(name)) throw Error("Invalid Google review resource.");
  const {
    GBP_REFRESH_TOKEN: refresh_token,
    GBP_CLIENT_ID: client_id,
    GBP_CLIENT_SECRET: client_secret,
    GBP_LOCATIONS: allowed,
  } = process.env;
  if (!refresh_token || !client_id || !client_secret || !allowed)
    throw Error(
      "Connect the Business Profile account and configure its eligible locations.",
    );
  if (
    !allowed
      .split(",")
      .map((s) => s.trim())
      .includes(name.split("/reviews/")[0])
  )
    throw Error(
      "This location is outside the configured Business Profile locations.",
    );
  const auth = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      refresh_token,
      client_id,
      client_secret,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!auth.ok) throw Error("Reconnect the Business Profile account.");
  const { access_token } = await auth.json();
  const result = await fetch("https://mybusiness.googleapis.com/v4/" + name, {
    headers: { Authorization: "Bearer " + access_token },
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  if (!result.ok) throw Error("Google could not return this review.");
  const review = await result.json();
  if (review.name !== name || !Number.isFinite(Date.parse(review.updateTime)))
    throw Error("Google returned an incomplete review.");
  return review;
}

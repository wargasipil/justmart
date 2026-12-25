// The one password rule (card BF2, v2.1.1): at least 8 characters with
// letters and numbers, the same for a new user, a password the owner sets,
// Profil and /reset. The server enforces it too (user.checkNewPassword), so
// these only spare a round trip.

export const PASSWORD_MIN = 8;

export const passwordLongEnough = (pw: string) => pw.length >= PASSWORD_MIN;
export const passwordMixed = (pw: string) => /[A-Za-z]/.test(pw) && /\d/.test(pw);

// passwordProblem is the first rule a password breaks, as a text key
// (validation.*), or undefined when it is fine.
export function passwordProblem(pw: string): "validation.passwordMin" | "validation.passwordMix" | undefined {
  if (!passwordLongEnough(pw)) return "validation.passwordMin";
  if (!passwordMixed(pw)) return "validation.passwordMix";
  return undefined;
}

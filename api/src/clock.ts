// The one place the API reads the time. Step 3 adds a simulated offset here,
// so deadlines can be tested without waiting.
export function now(): Date {
  return new Date();
}

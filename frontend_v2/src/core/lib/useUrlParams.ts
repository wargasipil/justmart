import { useCallback, useRef } from "react";
import { type NavigateOptions, useSearchParams } from "react-router";

type Update = (prev: URLSearchParams) => URLSearchParams;

// useSearchParams, but two updates in a row both land. React Router hands
// a functional update the params of the LAST RENDER, not of the last call,
// so tapping "Diterima" and committing a date range before the page has
// re-rendered dropped the first change (d=received). Each update here
// starts from the previous update's result until the URL catches up.
export function useUrlParams(): [URLSearchParams, (fn: Update, opts?: NavigateOptions) => void] {
  const [params, setParams] = useSearchParams();
  const latest = useRef(params);
  const seen = useRef(params.toString());
  if (params.toString() !== seen.current) {
    seen.current = params.toString();
    latest.current = params;
  }
  const update = useCallback(
    (fn: Update, opts?: NavigateOptions) => {
      const next = fn(new URLSearchParams(latest.current));
      latest.current = next;
      setParams(next, opts);
    },
    [setParams],
  );
  return [params, update];
}

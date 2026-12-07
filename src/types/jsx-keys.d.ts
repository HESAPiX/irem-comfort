// The repository consumes React's runtime package but does not include the
// matching DefinitelyTyped package. Preserve standard JSX key typing so the
// existing TS check can cover the app without inventing component props.
declare namespace JSX {
  interface IntrinsicAttributes {
    key?: string | number;
  }
}

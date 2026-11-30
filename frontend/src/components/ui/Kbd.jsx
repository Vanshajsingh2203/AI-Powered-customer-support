// Keyboard key hint, e.g. <Kbd>Ctrl</Kbd> + <Kbd>Enter</Kbd>
function Kbd({ children }) {
  return (
    <kbd
      style={{
        display: 'inline-grid',
        placeItems: 'center',
        minWidth: 18,
        height: 18,
        padding: '0 5px',
        fontFamily: 'inherit',
        fontSize: 11,
        fontWeight: 500,
        color: 'var(--color-text-secondary)',
        background: 'var(--color-surface)',
        border: '1px solid var(--color-border-strong)',
        borderBottomWidth: 2,
        borderRadius: 4,
      }}
    >
      {children}
    </kbd>
  );
}

export default Kbd;

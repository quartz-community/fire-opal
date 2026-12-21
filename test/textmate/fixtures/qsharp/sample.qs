namespace Demo {
    open Microsoft.Quantum.Intrinsic;

    /// Prepares a Bell pair.
    operation Bell() : (Result, Result) {
        use (q1, q2) = (Qubit(), Qubit());
        H(q1);
        CNOT(q1, q2);
        let r = (M(q1), M(q2));
        ResetAll([q1, q2]);
        return r;
    }
}

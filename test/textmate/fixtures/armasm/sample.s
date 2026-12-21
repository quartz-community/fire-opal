        AREA    |.text|, CODE, READONLY
; add two numbers
        EXPORT  add
add     PROC
        ADD     r0, r0, r1      ; r0 = r0 + r1
        LDR     r2, =0x1000
        STMFD   sp!, {r4-r6, lr}
        BX      lr
        ENDP
        END

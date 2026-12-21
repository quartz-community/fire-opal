#lang racket/base
;; Opal's own sample (MIT): the reader's syntax and common forms, after The Racket Reference
;; (https://docs.racket-lang.org/reference/reader.html) and The Racket Guide.
(require racket/list
         racket/string
         (only-in racket/math pi sqr)
         (for-syntax racket/base syntax/parse))
(provide greet (struct-out point) shape-area)

#| A block comment
   #| nested |# still a comment
|#

#;(this whole form (is commented out))
(define kept #;ignored 42)

(define greeting "Hello,\tworld!\n\x41λ")
(define bytes-value #"raw\0bytes")
(define pattern #rx"^[a-z]+$")
(define perl-pattern #px"\\d{3}-\\d{4}")
(define here #<<EOS
Here strings keep "quotes" and \backslashes
as they are.
EOS
  )

(define chars (list #\a #\space #\newline #λ #\( #\nul #\177))
(define bools (list #t #f #true #false))
(define numbers
  (list 42 -17 3.14 6.02e23 1/3 -5/7 #e1.5 #i3/4 #x1F #o777 #b1010 #d10
        +inf.0 -nan.0 1+2i 3.0-4.5i 2@1.57 1e-3 12#.# .5))
(define quoted '(a b (c . d) "str" 1))
(define sym 'symbol)
(define quasi `(1 ,(+ 1 1) ,@(list 3 4)))
(define vec #(1 2 3))
(define table #hash((a . 1) (b . 2)))
(define boxed #&10)
(define odd-name '|a symbol with spaces|)

(define (greet name #:greeting [greeting "Hello"] . rest)
  (printf "~a, ~a!~n" greeting name)
  (for/list ([r (in-list rest)])
    (string-upcase r)))

(define ((adder n) m) (+ n m))

(define-values (q r) (quotient/remainder 17 5))

(struct point (x y) #:transparent)
(struct point3d point ([z #:mutable]))

(define (shape-area shape)
  (match shape
    [(list 'circle r) (* pi (sqr r))]
    [(list 'rect w h) (* w h)]
    [_ (error 'shape-area "unknown shape: ~e" shape)]))

(define-syntax-rule (swap! a b)
  (let ([tmp a])
    (set! a b)
    (set! b tmp)))

(define-syntax (my-unless stx)
  (syntax-parse stx
    [(_ test:expr body ...+)
     #'(if test (void) (begin body ...))]))

(let loop ([i 0] [acc '()])
  (cond
    [(>= i 10) (reverse acc)]
    [else (loop (add1 i) (cons (* i i) acc))]))

(define square (λ (x) (* x x)))
(define variadic (lambda args (apply + args)))
(define cases (case-lambda [(x) x] [(x y) (+ x y)]))

(with-handlers ([exn:fail? (lambda (e) (displayln (exn-message e)))])
  (raise-user-error 'demo "failed"))

(module+ test
  (require rackunit)
  (check-equal? (greet "you") '()))

---
"@quartz-community/opal": patch
---

Rich tokens are more accurate in Ruby and PHP. Ruby: a method after a number Prism ended with its dot (`256.times`, `$1.to_i`, `1.upto(3)`) is a method (`property-access`), and a keyword there (`1.end`) no longer ends the method around it; a call without parentheses also takes a global variable Prism leaves plain (`check_cookie $1`, `puts $!`) or a heredoc Prism misses (`class_eval <<-RUBY, __FILE__`) as its argument; `@x ||= lambda do` and `@xs << lambda do` colour `lambda` (the `do` is its); a parameter before a call's `do` is the parameter (`Dir.chdir path do`); a block's numbered parameters (`_1` to `_9`, in its interpolations too) are parameters. PHP: the traits a class, a trait or an enum uses (`use Logs, \Ns\Caches;` in its body) are `class-name`.

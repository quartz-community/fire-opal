---
"@quartz-community/opal": minor
---

Rich tokens for Rust colour a path's last name that isn't called as a function by reference (`property-access`, the function colour, as JavaScript's `obj.attr`): `.map(String::from)`, `.fold(0, Add::add)`, `str::parse`, `mem::drop`, `Self::helper`; a path's modules (`a::b::C`), paths in patterns (`E::v =>`, `if let E::v`), `use` declarations and `pub(in a::b)` stay plain. A macro after `crate::`, `super::` or `self::` (`crate::m!(…)`, which Prism leaves uncoloured) gets Prism's macro colour (`property`). Fixed: a function's body after its return type or `where` clause (`-> T { x }`, `where T: Copy { x }`) was taken for a struct literal, which left its parameters plain; a lower-case struct's literal that starts with a shorthand field (`extents_t { x, width: 1 }`) was taken for a block.

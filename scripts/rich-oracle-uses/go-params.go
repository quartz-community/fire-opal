// Go's exact parameter uses, for scripts/rich-oracle-uses/check.ts: reads Go file paths (one
// per line) and prints a JSON line per file: the byte offsets of the identifiers go/parser's
// object resolution resolves to a function's parameter, receiver or named result (composite
// literal keys left out: they are fields). Run with `go run go-params.go`.
package main

import (
	"bufio"
	"encoding/json"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
)

type out struct {
	File string `json:"file"`
	Ok   bool   `json:"ok"`
	Uses []int  `json:"uses"`
}

func main() {
	sc := bufio.NewScanner(os.Stdin)
	enc := json.NewEncoder(os.Stdout)
	for sc.Scan() {
		path := sc.Text()
		fset := token.NewFileSet()
		f, err := parser.ParseFile(fset, path, nil, parser.AllErrors)
		o := out{File: path, Ok: err == nil, Uses: []int{}}
		if f != nil {
			params := map[*ast.Field]bool{}
			ast.Inspect(f, func(n ast.Node) bool {
				var lists []*ast.FieldList
				switch x := n.(type) {
				case *ast.FuncDecl:
					lists = append(lists, x.Recv)
				case *ast.FuncType:
					lists = append(lists, x.Params, x.Results)
				}
				for _, l := range lists {
					if l != nil {
						for _, fl := range l.List {
							params[fl] = true
						}
					}
				}
				return true
			})
			keys := map[*ast.Ident]bool{}
			ast.Inspect(f, func(n ast.Node) bool {
				if cl, ok := n.(*ast.CompositeLit); ok {
					for _, e := range cl.Elts {
						if kv, ok := e.(*ast.KeyValueExpr); ok {
							if id, ok := kv.Key.(*ast.Ident); ok {
								keys[id] = true
							}
						}
					}
				}
				return true
			})
			ast.Inspect(f, func(n ast.Node) bool {
				id, ok := n.(*ast.Ident)
				if !ok || id.Obj == nil || id.Obj.Kind != ast.Var || keys[id] {
					return true
				}
				fl, ok := id.Obj.Decl.(*ast.Field)
				if !ok || !params[fl] {
					return true
				}
				for _, nm := range fl.Names {
					if nm == id {
						return true
					}
				}
				o.Uses = append(o.Uses, fset.Position(id.Pos()).Offset)
				return true
			})
		}
		enc.Encode(o)
	}
}

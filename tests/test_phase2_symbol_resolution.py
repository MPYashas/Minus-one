"""Phase 2.1 regression tests for ambiguity-safe cross-file symbol resolution."""

from pathlib import Path

from app.services.analyzer import analyze_repository


def _write_repo(tmp_path: Path, files: dict[str, str]) -> Path:
    repo = tmp_path / "repo"
    repo.mkdir()
    for rel_path, content in files.items():
        target = repo / rel_path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
    return repo


def _knowledge_edges(repo: Path, edge_type: str | None = None) -> list[tuple[str, str, str]]:
    analysis, _ = analyze_repository(repo)
    return [
        (e.source, e.target, e.type)
        for e in analysis.knowledge_graph.edges
        if edge_type is None or e.type == edge_type
    ]


def test_a_correct_imported_function_disambiguates_duplicate_names(tmp_path: Path):
    """Test A: routes.py explicitly imports process from a.py when b.py also defines process."""
    repo = _write_repo(
        tmp_path,
        {
            "a.py": "def process(x):\n    return x + 1\n",
            "b.py": "def process(x):\n    return x * 2\n",
            "routes.py": (
                "from a import process\n\n"
                "def handle():\n"
                "    return process(10)\n"
            ),
        },
    )
    call_edges = _knowledge_edges(repo, "calls")
    handle_calls = [tgt for src, tgt, _ in call_edges if src == "routes.handle"]
    assert "a.process" in handle_calls
    assert "b.process" not in handle_calls


def test_b_ambiguous_global_fallback_creates_no_arbitrary_edge(tmp_path: Path):
    """Test B: Two unrelated files define process; third file calls process without import -> no edge."""
    repo = _write_repo(
        tmp_path,
        {
            "a.py": "def process(x):\n    return x + 1\n",
            "b.py": "def process(x):\n    return x * 2\n",
            "caller.py": "def run():\n    return process(5)\n",
        },
    )
    call_edges = _knowledge_edges(repo, "calls")
    run_calls = [tgt for src, tgt, _ in call_edges if src == "caller.run"]
    assert run_calls == []


def test_c_unique_global_fallback_still_resolves(tmp_path: Path):
    """Test C: Only one file defines unique_helper -> global fallback still resolves."""
    repo = _write_repo(
        tmp_path,
        {
            "helpers.py": "def unique_helper():\n    return 42\n",
            "caller.py": "def run():\n    return unique_helper()\n",
        },
    )
    call_edges = _knowledge_edges(repo, "calls")
    assert ("caller.run", "helpers.unique_helper", "calls") in call_edges


def test_d_duplicate_class_names_do_not_create_arbitrary_inherits_edge(tmp_path: Path):
    """Test D: Two files define BaseService; child without resolvable import gets no arbitrary inherits edge."""
    repo = _write_repo(
        tmp_path,
        {
            "a.py": "class BaseService:\n    pass\n",
            "b.py": "class BaseService:\n    pass\n",
            "child.py": "class ChildService(BaseService):\n    pass\n",
        },
    )
    inherits_edges = _knowledge_edges(repo, "inherits")
    child_inherits = [tgt for src, tgt, _ in inherits_edges if src == "child.ChildService"]
    assert child_inherits == []


def test_d2_imported_class_disambiguates_inherits_edge(tmp_path: Path):
    """Imported BaseService resolves inherits edge to the imported module's class."""
    repo = _write_repo(
        tmp_path,
        {
            "a.py": "class BaseService:\n    pass\n",
            "b.py": "class BaseService:\n    pass\n",
            "child.py": "from b import BaseService\n\nclass ChildService(BaseService):\n    pass\n",
        },
    )
    inherits_edges = _knowledge_edges(repo, "inherits")
    assert ("child.ChildService", "b.BaseService", "inherits") in inherits_edges


def test_e_existing_local_resolution_preserved(tmp_path: Path):
    """Test E: Same-file function and class relationships resolve locally even if other files share names."""
    repo = _write_repo(
        tmp_path,
        {
            "other.py": (
                "def helper():\n    return 0\n\n"
                "class Base:\n    pass\n"
            ),
            "main.py": (
                "class Base:\n    pass\n\n"
                "class Derived(Base):\n"
                "    def run(self):\n"
                "        return helper()\n\n"
                "def helper():\n"
                "    return 1\n"
            ),
        },
    )
    edges = _knowledge_edges(repo)
    assert ("main.Derived", "main.Base", "inherits") in edges
    assert ("main.Derived", "main.helper", "calls") in edges


def test_go_package_qualified_and_duplicate_names(tmp_path: Path):
    """Go: package-qualified call resolves to imported package even when another package defines the same name."""
    repo = _write_repo(
        tmp_path,
        {
            "go.mod": "module example.com/app\n\ngo 1.21\n",
            "pkg/a/service.go": "package a\n\nfunc Process(x int) int {\n\treturn x + 1\n}\n",
            "pkg/b/service.go": "package b\n\nfunc Process(x int) int {\n\treturn x * 2\n}\n",
            "cmd/main.go": (
                "package main\n\n"
                "import \"example.com/app/pkg/a\"\n\n"
                "func main() {\n"
                "\t_ = a.Process(10)\n"
                "}\n"
            ),
        },
    )
    call_edges = _knowledge_edges(repo, "calls")
    main_calls = [tgt for src, tgt, _ in call_edges if src.endswith(".main")]
    assert len(main_calls) == 1
    assert "pkg.a.service.Process" in main_calls
    assert "pkg.b.service.Process" not in main_calls


def test_go_aliased_import_disambiguates_packages(tmp_path: Path):
    """Go: aliased import resolves alias.Func() to the aliased package."""
    repo = _write_repo(
        tmp_path,
        {
            "go.mod": "module example.com/app\n\ngo 1.21\n",
            "a/ops.go": "package a\n\nfunc Run() int {\n\treturn 1\n}\n",
            "b/ops.go": "package b\n\nfunc Run() int {\n\treturn 2\n}\n",
            "main.go": (
                "package main\n\n"
                "import (\n"
                "\talpha \"example.com/app/a\"\n"
                "\tbeta \"example.com/app/b\"\n"
                ")\n\n"
                "func main() {\n"
                "\t_ = alpha.Run()\n"
                "}\n"
            ),
        },
    )
    call_edges = _knowledge_edges(repo, "calls")
    main_calls = [tgt for src, tgt, _ in call_edges if src == "main.main"]
    assert main_calls == ["a.ops.Run"]


def test_go_same_package_and_ambiguous_cross_package(tmp_path: Path):
    """Go: same-package sibling file resolves, while unimported duplicate across packages stays unresolved."""
    repo = _write_repo(
        tmp_path,
        {
            "go.mod": "module example.com/app\n\ngo 1.21\n",
            "a/one.go": "package a\n\nfunc Compute() int {\n\treturn helper()\n}\n",
            "a/two.go": "package a\n\nfunc helper() int {\n\treturn 7\n}\n",
            "b/other.go": "package b\n\nfunc helper() int {\n\treturn 9\n}\n\nfunc Compute() int {\n\treturn 0\n}\n",
            "main.go": "package main\n\nfunc main() {\n\t_ = Compute()\n}\n",
        },
    )
    call_edges = _knowledge_edges(repo, "calls")
    a_calls = [tgt for src, tgt, _ in call_edges if src == "a.one.Compute"]
    main_calls = [tgt for src, tgt, _ in call_edges if src == "main.main"]
    assert a_calls == ["a.two.helper"]
    assert main_calls == []


def test_rust_use_and_aliased_import_disambiguate_duplicates(tmp_path: Path):
    """Rust: `use crate::a::process` and `use crate::b::run as run_b` resolve to exact target modules."""
    repo = _write_repo(
        tmp_path,
        {
            "src/a.rs": "pub fn process() -> i32 { 1 }\npub fn run() -> i32 { 10 }\n",
            "src/b.rs": "pub fn process() -> i32 { 2 }\npub fn run() -> i32 { 20 }\n",
            "src/lib.rs": (
                "mod a;\n"
                "mod b;\n"
                "use crate::a::process;\n"
                "use crate::b::run as run_b;\n\n"
                "pub fn entry() -> i32 {\n"
                "    process() + run_b()\n"
                "}\n"
            ),
        },
    )
    call_edges = _knowledge_edges(repo, "calls")
    entry_calls = sorted(tgt for src, tgt, _ in call_edges if src == "src.lib.entry")
    assert entry_calls == ["src.a.process", "src.b.run"]


def test_rust_module_qualified_calls(tmp_path: Path):
    """Rust: `a::process()` and `crate::b::process()` resolve to their respective modules."""
    repo = _write_repo(
        tmp_path,
        {
            "src/a.rs": "pub fn process() -> i32 { 1 }\n",
            "src/b.rs": "pub fn process() -> i32 { 2 }\n",
            "src/lib.rs": (
                "mod a;\n"
                "mod b;\n"
                "use crate::a as mod_a;\n\n"
                "pub fn call_a() -> i32 {\n"
                "    mod_a::process()\n"
                "}\n\n"
                "pub fn call_b() -> i32 {\n"
                "    crate::b::process()\n"
                "}\n"
            ),
        },
    )
    call_edges = _knowledge_edges(repo, "calls")
    call_a_targets = [tgt for src, tgt, _ in call_edges if src == "src.lib.call_a"]
    call_b_targets = [tgt for src, tgt, _ in call_edges if src == "src.lib.call_b"]
    assert call_a_targets == ["src.a.process"]
    assert call_b_targets == ["src.b.process"]


def test_rust_ambiguous_imports_remain_unresolved(tmp_path: Path):
    """Rust: conflicting `use` imports for the same symbol name remain unresolved rather than arbitrary."""
    repo = _write_repo(
        tmp_path,
        {
            "src/a.rs": "pub fn process() -> i32 { 1 }\n",
            "src/b.rs": "pub fn process() -> i32 { 2 }\n",
            "src/lib.rs": (
                "mod a;\n"
                "mod b;\n"
                "use crate::a::process;\n"
                "use crate::b::process;\n\n"
                "pub fn entry() -> i32 {\n"
                "    process()\n"
                "}\n"
            ),
        },
    )
    call_edges = _knowledge_edges(repo, "calls")
    entry_calls = [tgt for src, tgt, _ in call_edges if src == "src.lib.entry"]
    assert entry_calls == []


def test_java_explicit_import_and_static_import_disambiguate_duplicates(tmp_path: Path):
    """Java: explicit class import and static import resolve to exact package despite duplicate names."""
    repo = _write_repo(
        tmp_path,
        {
            "com/alpha/Helper.java": (
                "package com.alpha;\n\n"
                "public class Helper {\n"
                "    public static int compute() { return 1; }\n"
                "}\n"
            ),
            "com/beta/Helper.java": (
                "package com.beta;\n\n"
                "public class Helper {\n"
                "    public static int compute() { return 2; }\n"
                "}\n"
            ),
            "com/app/Main.java": (
                "package com.app;\n"
                "import com.alpha.Helper;\n\n"
                "public class Main {\n"
                "    public int run() {\n"
                "        return Helper.compute();\n"
                "    }\n"
                "}\n"
            ),
        },
    )
    call_edges = _knowledge_edges(repo, "calls")
    run_calls = [tgt for src, tgt, _ in call_edges if src == "com.app.Main.run"]
    assert "com.alpha.Helper.compute" in run_calls
    assert "com.beta.Helper.compute" not in run_calls


def test_java_package_local_resolution(tmp_path: Path):
    """Java: same-package reference resolves locally even when another package defines the same class/method."""
    repo = _write_repo(
        tmp_path,
        {
            "com/alpha/Util.java": (
                "package com.alpha;\n\n"
                "public class Util {\n"
                "    public static int ping() { return 1; }\n"
                "}\n"
            ),
            "com/alpha/Service.java": (
                "package com.alpha;\n\n"
                "public class Service {\n"
                "    public int work() { return Util.ping(); }\n"
                "}\n"
            ),
            "com/beta/Util.java": (
                "package com.beta;\n\n"
                "public class Util {\n"
                "    public static int ping() { return 2; }\n"
                "}\n"
            ),
        },
    )
    call_edges = _knowledge_edges(repo, "calls")
    work_calls = [tgt for src, tgt, _ in call_edges if src == "com.alpha.Service.work"]
    assert "com.alpha.Util.ping" in work_calls
    assert "com.beta.Util.ping" not in work_calls


def test_java_wildcard_import_ambiguity_remains_unresolved(tmp_path: Path):
    """Java: conflicting wildcard imports (`a.*` and `b.*`) leave ambiguous symbol unresolved."""
    repo = _write_repo(
        tmp_path,
        {
            "com/alpha/Worker.java": (
                "package com.alpha;\n"
                "public class Worker { public static void run() {} }\n"
            ),
            "com/beta/Worker.java": (
                "package com.beta;\n"
                "public class Worker { public static void run() {} }\n"
            ),
            "com/app/Main.java": (
                "package com.app;\n"
                "import com.alpha.*;\n"
                "import com.beta.*;\n\n"
                "public class Main {\n"
                "    public void start() { Worker.run(); }\n"
                "}\n"
            ),
        },
    )
    call_edges = _knowledge_edges(repo, "calls")
    start_calls = [tgt for src, tgt, _ in call_edges if src == "com.app.Main.start"]
    assert start_calls == []


def test_java_inheritance_across_packages_and_ambiguity(tmp_path: Path):
    """Java: explicit import resolves cross-package extends; unimported duplicate base stays unresolved."""
    repo = _write_repo(
        tmp_path,
        {
            "com/alpha/BaseService.java": "package com.alpha;\npublic class BaseService {}\n",
            "com/beta/BaseService.java": "package com.beta;\npublic class BaseService {}\n",
            "com/app/GoodChild.java": (
                "package com.app;\n"
                "import com.alpha.BaseService;\n"
                "public class GoodChild extends BaseService {}\n"
            ),
            "com/other/AmbigChild.java": (
                "package com.other;\n"
                "public class AmbigChild extends BaseService {}\n"
            ),
        },
    )
    inherits_edges = _knowledge_edges(repo, "inherits")
    assert ("com.app.GoodChild", "com.alpha.BaseService", "inherits") in inherits_edges
    ambig_inherits = [tgt for src, tgt, _ in inherits_edges if src == "com.other.AmbigChild"]
    assert ambig_inherits == []


def test_csharp_namespace_using_and_alias_disambiguate_duplicates(tmp_path: Path):
    """C#: `using` directive and `using Alias = ...` resolve to exact namespace/type."""
    repo = _write_repo(
        tmp_path,
        {
            "Alpha/Helper.cs": (
                "namespace Company.Alpha {\n"
                "    public class Helper {\n"
                "        public static int Calc() { return 1; }\n"
                "    }\n"
                "}\n"
            ),
            "Beta/Helper.cs": (
                "namespace Company.Beta {\n"
                "    public class Helper {\n"
                "        public static int Calc() { return 2; }\n"
                "    }\n"
                "}\n"
            ),
            "App/Consumer.cs": (
                "using AlphaHelper = Company.Alpha.Helper;\n\n"
                "namespace Company.App {\n"
                "    public class Consumer {\n"
                "        public int Execute() { return AlphaHelper.Calc(); }\n"
                "    }\n"
                "}\n"
            ),
            "App/NsConsumer.cs": (
                "using Company.Beta;\n\n"
                "namespace Company.App {\n"
                "    public class NsConsumer {\n"
                "        public int Execute() { return Helper.Calc(); }\n"
                "    }\n"
                "}\n"
            ),
        },
    )
    call_edges = _knowledge_edges(repo, "calls")
    alias_calls = [tgt for src, tgt, _ in call_edges if src == "Company.App.Consumer.Execute()"]
    ns_calls = [tgt for src, tgt, _ in call_edges if src == "Company.App.NsConsumer.Execute()"]
    assert "Company.Alpha.Helper.Calc()" in alias_calls
    assert "Company.Beta.Helper.Calc()" not in alias_calls
    assert "Company.Beta.Helper.Calc()" in ns_calls
    assert "Company.Alpha.Helper.Calc()" not in ns_calls


def test_csharp_project_reference_scoping(tmp_path: Path):
    """C#: `.csproj` ProjectReference scopes symbol resolution to referenced projects only."""
    repo = _write_repo(
        tmp_path,
        {
            "Core/Core.csproj": "<Project Sdk=\"Microsoft.NET.Sdk\"></Project>\n",
            "Core/Shared.cs": (
                "namespace Shared {\n"
                "    public class Engine {\n"
                "        public static int Boot() { return 1; }\n"
                "    }\n"
                "}\n"
            ),
            "Unreferenced/Unreferenced.csproj": "<Project Sdk=\"Microsoft.NET.Sdk\"></Project>\n",
            "Unreferenced/Shared.cs": (
                "namespace Shared {\n"
                "    public class UnreferencedOnly {\n"
                "        public static int Ping() { return 99; }\n"
                "    }\n"
                "}\n"
            ),
            "App/App.csproj": (
                "<Project Sdk=\"Microsoft.NET.Sdk\">\n"
                "  <ItemGroup>\n"
                "    <ProjectReference Include=\"..\\Core\\Core.csproj\" />\n"
                "  </ItemGroup>\n"
                "</Project>\n"
            ),
            "App/Program.cs": (
                "using Shared;\n\n"
                "namespace App {\n"
                "    public class Program {\n"
                "        public static int Main() { return Engine.Boot() + UnreferencedOnly.Ping(); }\n"
                "    }\n"
                "}\n"
            ),
        },
    )
    call_edges = _knowledge_edges(repo, "calls")
    main_calls = [tgt for src, tgt, _ in call_edges if src == "App.Program.Main()"]
    assert "Shared.Engine.Boot()" in main_calls
    assert "Shared.UnreferencedOnly.Ping()" not in main_calls
    assert "Shared.UnreferencedOnly" not in main_calls


def test_csharp_duplicate_class_names_and_ambiguous_using(tmp_path: Path):
    """C#: conflicting `using` namespaces leave duplicate class inheritance/calls unresolved."""
    repo = _write_repo(
        tmp_path,
        {
            "Alpha/Base.cs": "namespace Company.Alpha { public class BaseService {} }\n",
            "Beta/Base.cs": "namespace Company.Beta { public class BaseService {} }\n",
            "App/GoodChild.cs": (
                "using Company.Beta;\n"
                "namespace Company.App { public class GoodChild : BaseService {} }\n"
            ),
            "App/AmbigChild.cs": (
                "using Company.Alpha;\n"
                "using Company.Beta;\n"
                "namespace Company.App { public class AmbigChild : BaseService {} }\n"
            ),
        },
    )
    inherits_edges = _knowledge_edges(repo, "inherits")
    assert ("Company.App.GoodChild", "Company.Beta.BaseService", "inherits") in inherits_edges
    ambig_inherits = [tgt for src, tgt, _ in inherits_edges if src == "Company.App.AmbigChild"]
    assert ambig_inherits == []


def test_c_include_connects_header_declaration_to_implementation(tmp_path: Path):
    """C: source including a.h resolves call to a.c's definition (not b.c or duplicate edges)."""
    repo = _write_repo(
        tmp_path,
        {
            "include/a.h": "int compute(int x);\n",
            "src/a.c": '#include "a.h"\nint compute(int x) { return x + 1; }\n',
            "include/b.h": "int compute(int x);\n",
            "src/b.c": '#include "b.h"\nint compute(int x) { return x * 2; }\n',
            "src/main.c": '#include "a.h"\nint main(void) { return compute(10); }\n',
        },
    )
    call_edges = _knowledge_edges(repo, "calls")
    main_calls = [tgt for src, tgt, _ in call_edges if src == "src.main.main"]
    assert main_calls == ["src.a.compute"]


def test_cpp_include_and_header_to_impl_resolution(tmp_path: Path):
    """C++: source including a.hpp resolves call to a.cpp's implementation over a.hpp declaration."""
    repo = _write_repo(
        tmp_path,
        {
            "include/a.hpp": "int process(int x);\n",
            "src/a.cpp": '#include "a.hpp"\nint process(int x) { return x + 1; }\n',
            "include/b.hpp": "int process(int x);\n",
            "src/b.cpp": '#include "b.hpp"\nint process(int x) { return x * 2; }\n',
            "src/main.cpp": '#include "a.hpp"\nint main() { return process(5); }\n',
        },
    )
    call_edges = _knowledge_edges(repo, "calls")
    main_calls = [tgt for src, tgt, _ in call_edges if src == "src.main.main"]
    assert main_calls == ["src.a.process"]


def test_cpp_namespace_qualified_calls_across_headers(tmp_path: Path):
    """C++: namespace-qualified call `alpha::compute()` disambiguates even when both headers are included."""
    repo = _write_repo(
        tmp_path,
        {
            "include/a.hpp": "namespace alpha { int compute(int x); }\n",
            "src/a.cpp": '#include "a.hpp"\nnamespace alpha { int compute(int x) { return x + 1; } }\n',
            "include/b.hpp": "namespace beta { int compute(int x); }\n",
            "src/b.cpp": '#include "b.hpp"\nnamespace beta { int compute(int x) { return x * 2; } }\n',
            "src/main.cpp": (
                '#include "a.hpp"\n'
                '#include "b.hpp"\n'
                "int main() { return alpha::compute(5); }\n"
            ),
        },
    )
    call_edges = _knowledge_edges(repo, "calls")
    main_calls = [tgt for src, tgt, _ in call_edges if src == "src.main.main"]
    assert main_calls == ["src.a.alpha.compute"]


def test_c_cpp_ambiguous_includes_remain_unresolved(tmp_path: Path):
    """C/C++: including two headers with identical unqualified function names leaves call unresolved."""
    repo = _write_repo(
        tmp_path,
        {
            "include/a.h": "int compute(int x);\n",
            "src/a.c": '#include "a.h"\nint compute(int x) { return x + 1; }\n',
            "include/b.h": "int compute(int x);\n",
            "src/b.c": '#include "b.h"\nint compute(int x) { return x * 2; }\n',
            "src/both.c": '#include "a.h"\n#include "b.h"\nint run_both(void) { return compute(1); }\n',
            "src/neither.c": "int run_neither(void) { return compute(2); }\n",
        },
    )
    call_edges = _knowledge_edges(repo, "calls")
    both_calls = [tgt for src, tgt, _ in call_edges if src == "src.both.run_both"]
    neither_calls = [tgt for src, tgt, _ in call_edges if src == "src.neither.run_neither"]
    assert both_calls == []
    assert neither_calls == []


def test_same_file_symbol_collision_does_not_pick_arbitrarily(tmp_path: Path):
    """Same-file duplicate short names (e.g. two namespaces in one file) stay unresolved when unqualified."""
    repo = _write_repo(
        tmp_path,
        {
            "ns.cpp": (
                "namespace alpha { int compute(int x) { return x + 1; } }\n"
                "namespace beta { int compute(int x) { return x * 2; } }\n"
                "int main() { return compute(5); }\n"
                "int main_qual() { return alpha::compute(5); }\n"
            ),
        },
    )
    call_edges = _knowledge_edges(repo, "calls")
    unqual_calls = [tgt for src, tgt, _ in call_edges if src == "ns.main"]
    qual_calls = [tgt for src, tgt, _ in call_edges if src == "ns.main_qual"]
    assert unqual_calls == []
    assert qual_calls == ["ns.alpha.compute"]





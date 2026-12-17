package main

import (
	"context"
	"strings"
	"testing"
)

// grants：MySQL 视角——catalog 拿到账户后逐个 SHOW GRANTS，输出原样透传。
func TestGrantsMySQL(t *testing.T) {
	a, _ := databaseTestAPI(t)
	a.databases.run = func(_ context.Context, engine, query, database, password string) (string, error) {
		switch {
		case strings.Contains(query, "SHOW DATABASES"):
			return "appdb\n", nil
		case strings.Contains(query, "FROM mysql.user"):
			return "root\tlocalhost\nappuser\t%\n", nil
		case strings.HasPrefix(strings.TrimSpace(query), "SHOW GRANTS FOR 'appuser'"):
			return "Grants for appuser@%\nGRANT SELECT ON `appdb`.* TO `appuser`@`%`\n", nil
		case strings.HasPrefix(strings.TrimSpace(query), "SHOW GRANTS FOR 'root'"):
			return "Grants for root@localhost\nGRANT ALL PRIVILEGES ON *.* TO `root`@`localhost`\n", nil
		}
		return "", nil
	}
	items, err := a.databases.grants(context.Background(), "mysql")
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 2 {
		t.Fatalf("应有两个账户的权限，得到 %d：%+v", len(items), items)
	}
	byUser := map[string]databaseGrantView{}
	for _, item := range items {
		byUser[item.User] = item
	}
	rootView, ok := byUser["root"]
	if !ok || rootView.Host != "localhost" || len(rootView.Grants) != 1 {
		t.Fatalf("root 权限视图不对：%+v", rootView)
	}
	appView, ok := byUser["appuser"]
	if !ok || appView.Host != "%" || len(appView.Grants) != 1 ||
		!strings.Contains(appView.Grants[0], "GRANT SELECT") {
		t.Fatalf("appuser 权限视图不对：%+v", appView)
	}
	// SHOW GRANTS 输出里的「Grants for ...」表头行不应透传。
	if strings.Contains(strings.Join(rootView.Grants, "\n"), "Grants for") {
		t.Fatalf("表头行不应出现在权限里：%+v", rootView.Grants)
	}
}

// grants：PostgreSQL 视角——pg_roles 属性翻译成摘要。
func TestGrantsPostgreSQL(t *testing.T) {
	a, _ := databaseTestAPI(t)
	a.databases.run = func(_ context.Context, engine, query, database, password string) (string, error) {
		switch {
		case strings.Contains(query, "FROM pg_database"):
			return "postgres\nappdb\n", nil
		case strings.Contains(query, "rolname, rolsuper, rolcreaterole, rolcreatedb FROM pg_roles"):
			return "appuser\tf\tf\tf\nsuperman\tt\tt\tf\n", nil
		}
		return "", nil
	}
	items, err := a.databases.grants(context.Background(), "postgresql")
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 2 {
		t.Fatalf("应有两个账户，得到 %d：%+v", len(items), items)
	}
	byUser := map[string]databaseGrantView{}
	for _, item := range items {
		byUser[item.User] = item
	}
	if g := byUser["appuser"].Grants; len(g) != 1 || g[0] != "普通账户" {
		t.Fatalf("普通账户摘要不对：%+v", g)
	}
	if g := byUser["superman"].Grants; len(g) != 2 {
		t.Fatalf("超级账户摘要不对：%+v", g)
	}
}

# Black Arena Online

Keycloak認証つきの3DブラウザPvPアリーナです。`../hello-browsergame1` のKeycloak + FastAPI + WebSocket構成を参考にしつつ、ゲーム部分をリアルタイム3D対戦にしています。

## 起動

```bash
docker compose up -d --build
```

ブラウザで http://localhost:8100 を開きます。

Keycloak管理画面は http://localhost:8180/admin です。

## テストユーザー

| user | password |
| --- | --- |
| `alice` | `alicepass` |
| `bob` | `bobpass` |
| `testuser` | `password` |

別ブラウザ、シークレットウィンドウ、または別プロファイルで別ユーザーとしてログインするとPvPできます。

## 操作

| 入力 | 操作 |
| --- | --- |
| WASD / 矢印 | 移動 |
| S / ↓ | 後ろを向かずに後退、前方ガード |
| マウス | 視点操作 |
| 左クリック | 斬撃 |
| Space | ジャンプ |
| Shift + W | 前方に走る |
| Shift | ステップ |
| R | 黒精霊解放 |

## 構成

- `backend/app/main.py`: FastAPI本体、静的ファイル配信、Keycloak初期化
- `backend/app/auth.py`: Keycloak OIDC設定
- `backend/app/ws.py`: サーバー権威のPvPアリーナ、移動、攻撃、HP、リスポーン
- `backend/static/js/main.js`: Three.jsの3Dクライアント
- `keycloak/import/realm-game.json`: realm/client/test users

## 検証

```bash
cd backend
python -m pytest tests -q
```

## 停止

```bash
docker compose down
```

Keycloakのローカル状態も消す場合:

```bash
docker compose down -v
```

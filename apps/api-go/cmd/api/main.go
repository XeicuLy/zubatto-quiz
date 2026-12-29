// api は Go 版の API サーバーを動かす。
package main

import (
	"log"
	"net/http"

	"github.com/XeicuLy/zubatto-quiz/apps/api-go/internal/httpapi"
)

// 127.0.0.1 を外すと、同じ Wi-Fi のほかの端末からもつながる
const addr = "127.0.0.1:8080"

func main() {
	log.Printf("http://%s で待ち受ける", addr)
	// ListenAndServe は動いている間は戻らない。戻るのは、ポートが使用中などで失敗したときだけ
	log.Fatal(http.ListenAndServe(addr, httpapi.NewHandler()))
}

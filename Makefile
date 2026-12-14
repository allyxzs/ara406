.PHONY: demo serve grafico test check

demo:
	./bin/ara406 demo

serve:
	./bin/ara406 serve

grafico:
	./bin/ara406 grafico

test:
	node --experimental-strip-types --test tests/ponte.test.ts

check: test grafico
	git diff --exit-code -- grafico.svg || echo 'grafico.svg mudou: confira e commite a nova versão'

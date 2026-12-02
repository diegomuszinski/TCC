# Molecular Lab

Aplicação web para organizar projetos, grupos experimentais, amostras, leituras de RT-qPCR e arquivos de sequenciamento, com cálculo relativo de expressão pelo método 2^-ΔΔCt.

## Executar com Docker

1. Copie `.env.example` para `.env`, defina um `JWT_SECRET` longo e aleatório e configure as credenciais de administrador.
2. Execute `docker compose up --build`.
3. Configure o primeiro administrador com `docker compose exec api npm run db:seed`.
4. Acesse <http://localhost:8080>. A API fica disponível em <http://localhost:4000/api/health>.
5. Cadastre usuários pesquisadores pela tela de acesso; o administrador pode alterar perfis pela API `PATCH /api/users/:id/role`.

O PostgreSQL e o repositório de arquivos são persistidos em volumes Docker.

## Executar localmente

Requer Node.js 20+ e PostgreSQL 16+.

1. Copie `.env.example` para `.env` e configure `DATABASE_URL`, `JWT_SECRET` e credenciais de administrador.
2. Execute `npm install`.
3. Execute `npm run db:generate` e `npm run db:migrate -w @molecular-lab/api -- --name init`.
4. Execute `npm run db:seed` para criar o administrador inicial.
5. Execute `npm run dev`.

O front-end abre em <http://localhost:5173> e a API em <http://localhost:4000>.

## Fluxo RT-qPCR

Cadastre genes de referência e alvo, crie grupos e marque um grupo como calibrador. Em seguida, cadastre um ensaio e insira/importa leituras em CSV com as colunas `sampleCode,geneSymbol,replicate,ct`. Valores Ct vazios ou `Undetermined` são tratados como ausentes; é necessário haver ao menos uma leitura válida para cada combinação de amostra e gene. O sistema agrega replicatas, sinaliza desvio-padrão acima de 0,5 ciclo e calcula ΔCt, ΔΔCt e `2^(-ΔΔCt)`.

Os resultados representam os cálculos sobre os dados informados e não substituem a avaliação da validade biológica do ensaio.

## Segurança e limitações

Senhas são armazenadas com hash bcrypt e a API exige token JWT. Perfis `RESEARCHER` e `ADMIN` podem alterar dados; `READER` tem acesso somente de leitura. Em produção, configure segredo JWT exclusivo, HTTPS, política de backups e controles de retenção adequados para os dados do laboratório. A aplicação gerencia arquivos NGS e seus metadados, mas não executa pipelines bioinformáticos.

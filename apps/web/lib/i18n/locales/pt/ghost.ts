export const ghostStrings = {
  accounts: {
    ghostLabel: 'Ghost',
    ghostDescription: 'Publique posts de blog com imagem destacada no seu site Ghost (Ghost(Pro) ou auto-hospedado).',
    ghostConnectTitle: 'Conectar Ghost',
    ghostConnectHint:
      'O Ghost não tem OAuth: crie uma integração Custom em Configurações → Integrações do Ghost e cole a URL da Admin API e a chave Admin API. A chave fica guardada encriptada e nunca é mostrada novamente.',
    ghostAdminUrlLabel: 'URL do Admin do Ghost (por exemplo https://blog.exemplo.com/ghost)',
    ghostAdminKeyLabel: 'Chave da Admin API (id:secret da integração Custom)',
    ghostConnect: 'Conectar Ghost',
    ghostSetupTitle: 'Como configurar',
    ghostSetupIntegration: 'No Admin do Ghost, abra Configurações → Integrações → Adicionar integração custom e dê um nome a ela.',
    ghostSetupKey: 'Copie a chave da Admin API (formato id:secret: 24 caracteres hex, dois-pontos e depois 64 caracteres hex).',
    ghostSetupUrl: 'Use a URL de Admin do seu site. Por exemplo https://blog.exemplo.com/ghost, ou https://exemplo.com/blog/ghost quando o Ghost roda em subdiretório. Sites Ghost(Pro) usam https://seusite.ghost.io/ghost.',
    ghostSecurityHint:
      'Quem tem a chave da Admin API pode gerenciar os posts do seu Ghost. Mantenha-a privada — se vazar, regenere a chave em Configurações → Integrações e reconecte.',
    ghostConnectError: 'Não foi possível conectar o Ghost. Confira a URL de Admin e a chave da Admin API e tente de novo.',
    ghostErrorInvalidUrl: 'Informe uma URL de Admin do Ghost válida com HTTPS (por exemplo https://blog.exemplo.com/ghost).',
    ghostErrorInvalidKey: 'A chave da Admin API do Ghost deve ser id:secret (24 caracteres hex, dois-pontos e depois 64 caracteres hex).',
    ghostErrorCredentialRejected: 'O Ghost recusou a chave da Admin API. Gere uma chave nova em Configurações → Integrações e tente de novo.',
    ghostErrorForbidden: 'Esta integração do Ghost não tem permissão para gerenciar posts.',
    ghostErrorSiteNotFound: 'A Admin API do Ghost não foi encontrada nessa URL. Confira o endereço e inclua /ghost em instalações em subdiretório.',
    ghostErrorInvalidResponse: 'Essa URL respondeu com uma página web em vez da Admin API do Ghost. Use a URL da Admin API com /ghost.',
    ghostErrorUrlNotAllowed: 'Esse endereço do Ghost não é um endereço HTTPS público.',
    ghostErrorUnavailable: 'Não foi possível alcançar o Ghost agora. Confira a URL e tente de novo.',
  },
};

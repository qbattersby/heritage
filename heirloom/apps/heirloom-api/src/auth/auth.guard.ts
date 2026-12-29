// Heritage. Modified 2026-12-29. AGPL-3.0-only.
import {
  CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { GqlContextType, GqlExecutionContext } from '@nestjs/graphql';
import { print, stripIgnoredCharacters, type GraphQLResolveInfo } from 'graphql';
import { PrismaService } from '../prisma/prisma.service';
import { IS_PUBLIC_KEY, requestOf, ROLES_KEY } from './decorators';
import { MutationScopeService } from './mutation-scope.service';
import { currentUser } from './session';
import { TreeAccessService } from './tree-access.service';
import viewerQueries from './viewer-queries.json';

const viewerReads = new Set<string>(Object.values(viewerQueries));
const research = 'query TreeResearch($id:ID!){tree(id:$id){id persons{id birthName nickname events{id type dateValue place citations{id}}}unions{id events{id type dateValue place citations{id}}}}}';
const editorWrites = new Set([
  'createPerson', 'updatePerson', 'linkRelative', 'updateUnion',
  'createEvent', 'updateEvent', 'createSource', 'updateSource', 'createCitation', 'linkMedia',
]);

// Roles are loaded from the current account and memberships on every request.
// The browser's treeRoles map is for presentation only.
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly scope: MutationScopeService,
    private readonly access: TreeAccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = requestOf(context);
    const user = await currentUser(this.prisma, req.cookies);
    req.user = user;
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;
    if (!user) throw new UnauthorizedException('Authentication required');
    const roles = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, targets);
    if (roles && !roles.includes(user.role)) throw new ForbiddenException('Insufficient role');
    if (user.role === 'ADMIN' || context.getType<GqlContextType>() !== 'graphql') return true;

    const gql = GqlExecutionContext.create(context);
    const info = gql.getInfo<GraphQLResolveInfo>();
    const field = info.fieldName;
    const args = gql.getArgs();
    if (info.operation.operation === 'query') {
      const operation = stripIgnoredCharacters(print(info.operation));
      // Only this exact document has one root and one tree variable. Its
      // batched child resolvers also require this request's verified grant.
      if (operation === research) {
        const id = field === 'tree' ? args.id : req.researchTreeId;
        if (typeof id === 'string' && await this.access.canContribute(user, id)) {
          req.researchTreeId = id;
          return true;
        }
        throw new ForbiddenException('Editor access required');
      }
      if (!viewerReads.has(operation)) throw new ForbiddenException('Read-only account');
      // Lists filter by membership and the tree resolver asserts access. For
      // a detail request, derive the tree from the record itself before reading.
      if (field === 'trees' || field === 'tree') return true;
      const treeId = await this.scope.resolveTreeId(field, args);
      if (treeId && await this.access.canView(user, treeId)) return true;
      throw new ForbiddenException('Record unavailable');
    }
    if (info.operation.operation === 'mutation' && editorWrites.has(field)) {
      const treeId = await this.scope.resolveTreeId(field, args);
      if (treeId && await this.access.canContribute(user, treeId)) return true;
    }
    throw new ForbiddenException('Read-only account');
  }
}
